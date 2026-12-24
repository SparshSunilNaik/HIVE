import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** What one request to the scripted model looked like, whatever protocol it used. */
export interface Asked { api: 'messages' | 'responses' | 'chat'; tools: string[]; prompt: string; results: string[]; schema: boolean; authorization: string; body: any }
export type Say = { text: string } | { tool: string; args: Record<string, unknown>; namespace?: string } | { status: number; message: string } | { hang: true };

/**
 * A model server without a model. It speaks the three protocols that coding tools use, and answers from a script.
 * With it the real command line programs can be tested in seconds, without an account and without cost.
 */
export async function scriptedModel(script: (a: Asked, n: number) => Say | Promise<Say>): Promise<{ url: string; asked: Asked[]; close(): Promise<void> }> {
  const asked: Asked[] = [];
  const text = (v: any): string => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(text).join('\n') : v?.text ?? v?.output ?? (v?.content !== undefined ? text(v.content) : ''));
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c);
    const path = (req.url ?? '').split('?')[0]!;
    const json = (status: number, v: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    if (path.endsWith('/models')) return json(200, { object: 'list', data: [{ id: 'scripted', object: 'model', created: 1, owned_by: 'test' }] });
    const api = path.endsWith('/messages') ? 'messages' : path.endsWith('/responses') ? 'responses' : path.endsWith('/chat/completions') ? 'chat' : null;
    if (!api) return json(404, { error: { message: `nothing at ${path}` } });
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const turns: any[] = body.messages ?? (Array.isArray(body.input) ? body.input : [{ role: 'user', content: body.input }]);
    const results = turns.flatMap((t) => (t.role === 'tool' ? [text(t.content)] : /call_output$/.test(t.type ?? '') ? [text(t.output)] : Array.isArray(t.content) ? t.content.filter((c: any) => c.type === 'tool_result').map((c: any) => text(c.content)) : []));
    const ask: Asked = {
      api, results, body, tools: (body.tools ?? []).flatMap((t: any) => (t.type === 'namespace' ? t.tools.map((x: any) => `${t.name}/${x.name}`) : [t.name ?? t.function?.name ?? t.type])), schema: !!(body.text?.format?.schema ?? body.response_format ?? body.output_config?.format),
      prompt: [text(body.system ?? body.instructions ?? ''), ...turns.map((t) => text(t.content ?? ''))].join('\n'), authorization: String(req.headers.authorization ?? req.headers['x-api-key'] ?? ''),
    };
    asked.push(ask);
    const say = await script(ask, asked.length);
    if ('hang' in say) return;
    if ('status' in say) return json(say.status, { type: 'error', error: { type: 'api_error', message: say.message } });
    if (body.stream === false || (body.stream === undefined && api !== 'chat')) return json(200, whole(api, say, body.model));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    stream(res, api, say, body.model);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked, close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }) };
}

type Answer = Extract<Say, { text: string } | { tool: string }>;
let serial = 0;
const USAGE = { in: 100, out: 20 };

function whole(api: Asked['api'], say: Answer, model: string): unknown {
  const id = `s${++serial}`;
  if (api === 'messages') return { id, type: 'message', role: 'assistant', model, content: ['tool' in say ? { type: 'tool_use', id: `toolu_${id}`, name: say.tool, input: say.args } : { type: 'text', text: say.text }], stop_reason: 'tool' in say ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: USAGE.in, output_tokens: USAGE.out } };
  if (api === 'responses') return { id, object: 'response', status: 'completed', model, output: [item(id, say)], usage: responseUsage };
  return { id, object: 'chat.completion', created: 1, model, choices: [{ index: 0, finish_reason: 'tool' in say ? 'tool_calls' : 'stop', message: { role: 'assistant', content: 'text' in say ? say.text : null, ...('tool' in say ? { tool_calls: [{ id: `call_${id}`, type: 'function', function: { name: say.tool, arguments: JSON.stringify(say.args) } }] } : {}) } }], usage: { prompt_tokens: USAGE.in, completion_tokens: USAGE.out, total_tokens: USAGE.in + USAGE.out } };
}
const responseUsage = { input_tokens: USAGE.in, input_tokens_details: { cached_tokens: 0 }, output_tokens: USAGE.out, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: USAGE.in + USAGE.out };
const item = (id: string, say: Answer) => ('tool' in say
  ? { type: 'function_call', id: `fc_${id}`, call_id: `call_${id}`, name: say.tool, ...(say.namespace ? { namespace: say.namespace } : {}), arguments: JSON.stringify(say.args), status: 'completed' }
  : { type: 'message', id: `msg_${id}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: say.text, annotations: [] }] });

function stream(res: ServerResponse, api: Asked['api'], say: Answer, model: string): void {
  const id = `s${++serial}`;
  const event = (type: string, v: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...v })}\n\n`);
  if (api === 'messages') {
    event('message_start', { message: { id: `msg_${id}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: USAGE.in, output_tokens: 1 } } });
    event('content_block_start', { index: 0, content_block: 'tool' in say ? { type: 'tool_use', id: `toolu_${id}`, name: say.tool, input: {} } : { type: 'text', text: '' } });
    event('content_block_delta', { index: 0, delta: 'tool' in say ? { type: 'input_json_delta', partial_json: JSON.stringify(say.args) } : { type: 'text_delta', text: say.text } });
    event('content_block_stop', { index: 0 });
    event('message_delta', { delta: { stop_reason: 'tool' in say ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: USAGE.out } });
    event('message_stop', {});
  } else if (api === 'responses') {
    const done = item(id, say);
    event('response.created', { response: { id, object: 'response', status: 'in_progress', model, output: [] } });
    event('response.output_item.added', { output_index: 0, item: { ...done, status: 'in_progress', ...('tool' in say ? { arguments: '' } : { content: [] }) } });
    if ('text' in say) event('response.output_text.delta', { item_id: `msg_${id}`, output_index: 0, content_index: 0, delta: say.text });
    event('response.output_item.done', { output_index: 0, item: done });
    event('response.completed', { response: { id, object: 'response', status: 'completed', model, output: [done], usage: responseUsage } });
  } else {
    const chunk = (delta: object, finish: string | null, extra: object = {}) => res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`);
    chunk({ role: 'assistant', content: 'text' in say ? say.text : null, ...('tool' in say ? { tool_calls: [{ index: 0, id: `call_${id}`, type: 'function', function: { name: say.tool, arguments: JSON.stringify(say.args) } }] } : {}) }, null);
    chunk({}, 'tool' in say ? 'tool_calls' : 'stop', { usage: { prompt_tokens: USAGE.in, completion_tokens: USAGE.out, total_tokens: USAGE.in + USAGE.out } });
    res.write('data: [DONE]\n\n');
  }
}
