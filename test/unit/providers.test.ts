import assert from 'node:assert/strict';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { ollama } from '../../src/providers/ollama.ts';
import { openai } from '../../src/providers/openai.ts';
import { HiveError } from '../../src/server/errors.ts';
import { fileTask, launch, modelTask, setup, until } from './helpers.ts';

const ask = { model: 'm', system: 's', prompt: 'p', maxTokens: 50, contextTokens: 4096, temperature: 0, seed: 1 };
const never = new AbortController().signal;
const is = (code: string) => (e: unknown) => e instanceof HiveError && e.code === code;

async function fake(t: TestContext, reply: (path: string, body: any, res: ServerResponse) => void) {
  const server = createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }).on('end', () => reply(req.url!, b ? JSON.parse(b) : null, res)); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test('ollama: streams an answer, counts tokens and drops private reasoning', async (t) => {
  let sent: any;
  const url = await fake(t, (_p, body, res) => { sent = body; res.write('{"message":{"thinking":"SECRET THOUGHT","content":""}}\n{"message":{"content":"{\\"te"}}\n'); res.end('{"message":{"content":"xt\\":1}"}}\n{"done":true,"done_reason":"stop","prompt_eval_count":12,"eval_count":5}\n'); });
  const seen: number[] = [];
  const r = await ollama(url).generate({ ...ask, schema: { type: 'object' } }, never, (n) => seen.push(n));
  assert.deepEqual({ text: r.text, p: r.promptTokens, c: r.completionTokens, m: r.measured }, { text: '{"text":1}', p: 12, c: 5, m: true });
  assert.ok(seen.at(-1) === 10);
  assert.equal(sent.think, false);
  assert.deepEqual(sent.format, { type: 'object' });
});

test('ollama: every failure has its own meaning', async (t) => {
  const url = await fake(t, (_p, body, res) => {
    if (body.model === 'missing') { res.writeHead(404); res.end('{"error":"not found"}'); }
    else if (body.model === 'broken') { res.writeHead(500); res.end('boom Bearer abcdefghijklmnopqrst'); }
    else if (body.model === 'cut') res.end('{"message":{"content":"half"}}\n');
    else if (body.model === 'long') res.end('{"message":{"content":"x"}}\n{"done":true,"done_reason":"length"}\n');
    else if (body.model === 'garbage') res.end('<html>\n');
    else if (body.model === 'moved') { res.writeHead(302, { location: 'http://example.com' }); res.end(); }
    else res.write('{"message":{"content":"waiting"}}\n');
  });
  const p = ollama(url);
  const run = (model: string, signal = never) => p.generate({ ...ask, model }, signal, () => undefined);
  await assert.rejects(run('missing'), is('model_missing'));
  await assert.rejects(run('broken'), (e: any) => is('provider_error')(e) && !e.message.includes('abcdefghij'));
  await assert.rejects(run('cut'), is('provider_error'));
  await assert.rejects(run('long'), is('invalid_output'));
  await assert.rejects(run('garbage'), is('provider_error'));
  await assert.rejects(run('moved'), is('provider_unavailable'));
  const c = new AbortController();
  setTimeout(() => c.abort(new HiveError('cancelled', 'stop')), 30);
  await assert.rejects(run('hang', c.signal), is('cancelled'));
  await assert.rejects(ollama('http://127.0.0.1:1').generate(ask, never, () => undefined), is('provider_unavailable'));
  assert.equal((await ollama('http://127.0.0.1:1').health()).ok, false);
});

test('openai-compatible: parses the stream, sends the key in a header and reports usage', async (t) => {
  const seen: any[] = [];
  const server = createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }).on('end', () => { seen.push([req.url, req.headers.authorization, b && JSON.parse(b)]); if (req.url === '/v1/models') return void res.end('{"data":[{"id":"a"},{"id":"text-embedding"}]}'); res.end('data: {"choices":[{"delta":{"content":"hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\ndata: [DONE]\n\n'); }); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const p = openai(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, 'test-key');
  const r = await p.generate(ask, never, () => undefined);
  assert.deepEqual([r.text, r.promptTokens, r.completionTokens, r.measured], ['hello', 3, 2, true]);
  assert.equal(seen[0][1], 'Bearer test-key');
  assert.deepEqual((await p.health()).models.map((m) => m.chat), [true, false]);
});

test('invalid structured output is retried with the reason, then fails cleanly', async (t) => {
  const answers = ['not json', '{"text": 5}', '{"text":"A proper answer that is long enough to pass."}'];
  const { engine, provider } = setup(t, { reply: (_r, n) => answers[n - 1] ?? 'not json' });
  const ok = await engine.finished(launch(engine, [modelTask('a'), fileTask(['a'])]).id);
  assert.equal(ok.state, 'completed');
  assert.match(provider.calls[1]!.prompt, /not valid JSON/);
  assert.match(provider.calls[2]!.prompt, /must be text/);
  const bad = await engine.finished(launch(engine, [modelTask('a'), fileTask(['a'])], { maxReplans: 0 }).id);
  assert.equal(bad.state, 'failed');
  assert.equal(bad.usage.modelCalls, 3);
});

test('when the model server goes away the mission pauses without losing attempts, and recovers', async (t) => {
  let down = true;
  const { engine } = setup(t, { reply: () => (down ? { error: new HiveError('provider_unavailable', 'Ollama is not running.') } : '{"text":"A proper answer that is long enough to pass."}') });
  const m = launch(engine, [modelTask('a'), fileTask(['a'])]);
  await until(() => engine.store.mission(m.id).state === 'paused');
  assert.match(engine.store.mission(m.id).error!, /not running/);
  down = false;
  engine.resume(m.id);
  const done = await engine.finished(m.id);
  assert.equal(done.state, 'completed');
  assert.equal(done.usage.retries, 0);
});

test('a model call that takes too long or falls silent is stopped and tried again', async (t) => {
  const { engine, events } = setup(t, { modelStallMs: 300, reply: (_r, n) => (n <= 2 ? { delayMs: 60_000 } : '{"text":"A proper answer that is long enough to pass."}') });
  const slow = await engine.finished(launch(engine, [modelTask('a', [], { timeoutMs: 120 }), fileTask(['a'])]).id);
  assert.equal(slow.state, 'completed');
  assert.deepEqual(events(slow.id).filter((e) => e.type === 'task.retry').map((e) => e.data.code), ['timeout', 'timeout']);
  const { engine: e2, events: ev2 } = setup(t, { modelStallMs: 300, reply: (_r, n) => (n === 1 ? { delayMs: 60_000 } : '{"text":"A proper answer that is long enough to pass."}') });
  const silent = await e2.finished(launch(e2, [modelTask('a'), fileTask(['a'])]).id);
  assert.equal(ev2(silent.id).find((e) => e.type === 'task.retry')!.data.code, 'stalled');
});

test('a role can use its own model', async (t) => {
  const { engine, provider } = setup(t, { settings: { roleModels: { critic: 'critic-model' } } });
  await engine.finished(launch(engine, [modelTask('a', [], { role: 'critic' }), fileTask(['a'])], {}, { model: 'main-model' }).id);
  assert.equal(provider.calls[0]!.model, 'critic-model');
  const role = engine.addRole({ name: 'Botanist', base: 'researcher', instructions: 'Mention plants by their Latin name.', model: 'plant-model' }, 3);
  assert.equal(engine.store.agents().filter((a) => a.customRole === role.id).length, 3);
  for (let i = 0; i < 12; i++) await engine.finished(launch(engine, [modelTask('r', [], { role: 'researcher' }), fileTask(['r'])], {}, { model: 'main-model' }).id);
  const special = provider.calls.filter((c) => c.model === 'plant-model');
  assert.ok(special.length > 0 && special.every((c) => c.system.includes('Latin name')));
});
