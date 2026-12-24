import { setTimeout as sleep } from 'node:timers/promises';
import { HiveError } from '../server/errors.ts';
import { abortReason } from './http.ts';
import { estimateTokens, type GenerateRequest, type Provider } from './types.ts';

export type FixtureReply = string | { text?: string; error?: HiveError; delayMs?: number };

/** A stand-in for a model server. Answers come from a script, so tests are exact and need no model. */
export function fixture(reply: (request: GenerateRequest, call: number) => FixtureReply = defaultReply): Provider & { calls: GenerateRequest[] } {
  const calls: GenerateRequest[] = [];
  return {
    id: 'fixture',
    calls,
    async health() {
      return { ok: true, detail: 'The fixture provider returns fixed text. It is not a model.', models: [{ name: 'fixture', bytes: null, family: null, chat: true }] };
    },
    async generate(request, signal, onProgress) {
      calls.push(request);
      const answer = reply(request, calls.length);
      const { text = '', error, delayMs = 5 } = typeof answer === 'string' ? { text: answer } : answer;
      try { await sleep(delayMs, undefined, { signal }); } catch { throw abortReason(signal); }
      if (error) throw error;
      onProgress(text.length);
      return { text, model: 'fixture', promptTokens: estimateTokens(request.system + request.prompt), completionTokens: estimateTokens(text), measured: false };
    },
  };
}

function defaultReply(request: GenerateRequest): string {
  switch (request.schemaName) {
    case 'findings': {
      const source = /<data-\w+ name="[^"]*">\n([\s\S]*?)\n<\/data-/.exec(request.prompt)?.[1] ?? '';
      const quotes = source.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length > 30).slice(0, 3);
      return JSON.stringify({ findings: quotes.map((quote) => ({ claim: quote, quote })) });
    }
    case 'critique': return JSON.stringify({ verdict: 'pass', issues: [] });
    case 'plan': return JSON.stringify({ tasks: [
      { id: 'collect', title: 'Collect what is known', role: 'researcher', instructions: 'Collect the relevant facts.', depends_on: [] },
      { id: 'options', title: 'Sketch the options', role: 'developer', instructions: 'Describe the workable options.', depends_on: [] },
      { id: 'weigh', title: 'Weigh the options', role: 'analyst', instructions: 'Compare the options with the facts.', depends_on: ['collect', 'options'] },
    ] });
    default: {
      const cited = [...new Set(request.prompt.match(/\[F\d+\]/g) ?? [])].slice(0, 6);
      return JSON.stringify({ text: `This is fixed text from the fixture provider, not a model answer. It stands where the work of a model would be. ${cited.join(' ')}`.trim(), open_questions: [] });
    }
  }
}
