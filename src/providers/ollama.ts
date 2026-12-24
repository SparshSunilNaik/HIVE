import { HiveError, redact } from '../server/errors.ts';
import { lines, request } from './http.ts';
import { estimateTokens, type GenerateRequest, type GenerateResult, type Health, type Provider } from './types.ts';

export function ollama(baseUrl: string): Provider {
  const base = baseUrl.replace(/\/+$/, '');
  return {
    id: 'ollama',

    async health(signal = AbortSignal.timeout(2500)): Promise<Health> {
      try {
        const [version, tags]: any[] = await Promise.all([
          request(`${base}/api/version`, { signal }).then((r) => r.json()),
          request(`${base}/api/tags`, { signal }).then((r) => r.json()),
        ]);
        const models = (Array.isArray(tags.models) ? tags.models : []).slice(0, 200).map((m: any) => ({
          name: String(m.name), bytes: Number(m.size) || null, family: m.details?.family ? String(m.details.family) : null,
          chat: !/embed|bert|minilm/i.test(`${m.name} ${m.details?.family ?? ''}`),
        }));
        const chat = models.filter((m: { chat: boolean }) => m.chat).length;
        return {
          ok: true, version: String(version.version), models,
          detail: chat ? `Ollama ${version.version} is running with ${chat} chat ${chat === 1 ? 'model' : 'models'}.` : 'Ollama is running, but no chat model is installed.',
        };
      } catch {
        return { ok: false, models: [], detail: 'Ollama is not running. Open the Ollama app, then check again.' };
      }
    },

    async generate(req: GenerateRequest, signal, onProgress): Promise<GenerateResult> {
      const response = await request(`${base}/api/chat`, {
        method: 'POST', signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: req.model, stream: true, think: false, keep_alive: req.keepAlive ?? '2m',
          messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.prompt }],
          ...(req.schema ? { format: req.schema } : {}),
          options: { num_ctx: req.contextTokens, num_predict: req.maxTokens, temperature: req.temperature, seed: req.seed },
        }),
      });
      let text = '';
      let last: any = null;
      for await (const line of lines(response, signal)) {
        let part: any;
        try { part = JSON.parse(line); } catch { throw new HiveError('provider_error', 'Ollama sent an answer that HIVE cannot read.'); }
        if (part.error) throw new HiveError('provider_error', `Ollama: ${redact(String(part.error).slice(0, 5000)).slice(0, 200)}`);
        // `message.thinking` is private model reasoning. It is dropped here and never stored.
        text += part.message?.content ?? '';
        onProgress(text.length);
        if (part.done) last = part;
      }
      if (!last) throw new HiveError('provider_error', 'Ollama stopped before the answer was complete.');
      const measured = Number.isFinite(last.prompt_eval_count) && Number.isFinite(last.eval_count);
      const usage = {
        promptTokens: measured ? last.prompt_eval_count : estimateTokens(req.system + req.prompt),
        completionTokens: measured ? last.eval_count : estimateTokens(text),
      };
      if (last.done_reason === 'length') throw new HiveError('invalid_output', 'The model reached its output limit before it finished.', usage);
      return { text, model: req.model, measured, ...usage };
    },

    async unload(model: string): Promise<void> {
      await request(`${base}/api/generate`, {
        method: 'POST', signal: AbortSignal.timeout(5000), headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, keep_alive: 0 }),
      }).then((r) => r.arrayBuffer()).catch(() => undefined);
    },
  };
}
