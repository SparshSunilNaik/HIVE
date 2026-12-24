import { HiveError, redact } from '../server/errors.ts';
import { lines, request } from './http.ts';
import { estimateTokens, type GenerateRequest, type GenerateResult, type Health, type Provider } from './types.ts';

/** Any server with the OpenAI chat completions API. The key comes from the environment and stays in this process. */
export function openai(baseUrl: string, key: string | undefined = process.env.HIVE_OPENAI_API_KEY): Provider {
  const base = baseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) };
  return {
    id: 'openai',

    async health(signal = AbortSignal.timeout(4000)): Promise<Health> {
      if (!base) return { ok: false, models: [], detail: 'Enter the address of an OpenAI-compatible server.' };
      try {
        const body: any = await request(`${base}/models`, { signal, headers }).then((r) => r.json());
        const models = (Array.isArray(body.data) ? body.data : []).slice(0, 200)
          .map((m: any) => ({ name: String(m.id), bytes: null, family: null, chat: !/embed/i.test(String(m.id)) }));
        return { ok: true, models, detail: `The server answered with ${models.length} models.` };
      } catch (error) {
        return { ok: false, models: [], detail: error instanceof HiveError ? error.message : 'The server did not answer.' };
      }
    },

    async generate(req: GenerateRequest, signal, onProgress): Promise<GenerateResult> {
      const response = await request(`${base}/chat/completions`, {
        method: 'POST', signal, headers,
        body: JSON.stringify({
          model: req.model, stream: true, stream_options: { include_usage: true }, max_tokens: req.maxTokens, temperature: req.temperature, seed: req.seed,
          messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.prompt }],
          ...(req.schema ? { response_format: { type: 'json_schema', json_schema: { name: req.schemaName ?? 'answer', schema: req.schema } } } : {}),
        }),
      });
      let text = '';
      let usage: any = null;
      let finish: string | null = null;
      for await (const line of lines(response, signal)) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') break;
        let part: any;
        try { part = JSON.parse(data); } catch { throw new HiveError('provider_error', 'The server sent an answer that HIVE cannot read.'); }
        if (part.error) throw new HiveError('provider_error', `The server reported: ${redact(String(part.error.message ?? part.error).slice(0, 5000)).slice(0, 200)}`);
        text += part.choices?.[0]?.delta?.content ?? '';
        finish = part.choices?.[0]?.finish_reason ?? finish;
        usage = part.usage ?? usage;
        onProgress(text.length);
      }
      if (!finish) throw new HiveError('provider_error', 'The server stopped before the answer was complete.');
      const measured = Number.isFinite(usage?.prompt_tokens) && Number.isFinite(usage?.completion_tokens);
      const used = {
        promptTokens: measured ? usage.prompt_tokens : estimateTokens(req.system + req.prompt),
        completionTokens: measured ? usage.completion_tokens : estimateTokens(text),
      };
      if (finish === 'length') throw new HiveError('invalid_output', 'The model reached its output limit before it finished.', used);
      return { text, model: req.model, measured, ...used };
    },
  };
}
