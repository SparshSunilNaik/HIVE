import { join } from 'node:path';
import { failure, usage, type Harness, type HarnessEvent } from './types.ts';

const rule = (action: string, effect: 'allow' | 'deny') => ({ action, resource: '*', effect });

export const opencode: Harness = {
  id: 'opencode', label: 'OpenCode', command: 'opencode', homepage: 'https://github.com/anomalyco/opencode', license: 'MIT', install: 'https://opencode.ai/docs',
  capabilities: { streaming: true, schema: false, usage: true, edit: true, localModel: true, mcpClient: true },
  confinement: 'own', guarded: true,
  limits: ['OpenCode does not always report the tokens of its last step, so counts can be too low.', 'Needs OpenCode 2. Version 1 has other permission settings, so HIVE refuses it.', 'Runs with your account appear in your OpenCode history.', 'Has no shell here, so it cannot run tests itself.'],
  prepare(job) {
    // Everything is denied first. The last matching rule wins, and the rules of an agent come after all others.
    const permissions = [rule('*', 'deny'), ...(job.access === 'none' ? [] : ['read', 'glob', 'grep'].map((a) => rule(a, 'allow'))), ...(job.access === 'write' ? [rule('edit', 'allow')] : []), rule('external_directory', 'deny')];
    const settings = {
      $schema: 'https://opencode.ai/config.json', update: 'disable', permissions, agents: { hive: { description: 'Runs one task for HIVE.', mode: 'primary', permissions } },
      ...(job.local ? { providers: { 'hive-local': { name: 'Local', package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: `${job.local.url}/v1`, apiKey: 'local' }, models: { [job.local.model]: { name: job.local.model } } } } } : {}),
    };
    const model = job.local ? `hive-local/${job.local.model}` : job.model;
    return {
      args: ['run', '--standalone', '--format', 'json', '--title', 'HIVE task', '--agent', 'hive', ...(model ? ['--model', model] : [])],
      env: job.local ? { XDG_CONFIG_HOME: join(job.state, 'config'), XDG_DATA_HOME: join(job.state, 'data'), XDG_CACHE_HOME: join(job.state, 'cache'), XDG_STATE_HOME: join(job.state, 'state') } : { XDG_CACHE_HOME: join(job.state, 'cache'), XDG_STATE_HOME: join(job.state, 'state') } as Record<string, string>,
      stdin: job.prompt,
      files: [{ path: join(job.cwd, 'opencode.json'), text: JSON.stringify(settings) }],
      // Its history, its log and the output of tools. Not its settings, plugins, programs or caches, which it would run later.
      ...(job.local ? {} : { own: { read: ['.config/opencode', '.local/share/opencode'].map((d) => join(job.home, d)), write: [`${join(job.home, '.local/share/opencode/opencode')}*`, `${join(job.home, '.local/share/opencode/auth.json')}*`, ...['log', 'shell', 'tool-output'].map((d) => join(job.home, '.local/share/opencode', d))] } }),
    };
  },
  reader() {
    let last = '';
    let prompt = 0;
    let completion = 0;
    let bad: HarnessEvent | null = null;
    return { line(line): HarnessEvent[] {
      const part = line.part ?? {};
      if (line.type === 'text') { last = String(part.text ?? ''); return [{ kind: 'text', chars: last.length }]; }
      if (line.type === 'tool_use') return [{ kind: 'tool', name: String(part.tool), detail: String(part.state?.input?.filePath ?? part.state?.input?.path ?? part.state?.input?.pattern ?? '') }];
      if (line.type === 'error') { bad = failure(line.error?.data?.message ?? line.error?.message ?? line.error); return [bad]; }
      if (line.type === 'step_finish') {
        const t = part.tokens ?? {};
        prompt += (t.input ?? 0) + (t.cache?.read ?? 0) + (t.cache?.write ?? 0);
        completion += (t.output ?? 0) + (t.reasoning ?? 0);
        return [usage(prompt, completion)];
      }
      return [];
    },
    // The program prints no closing line.
    end: () => (bad || !last ? [] : [{ kind: 'final', text: last }]) };
  },
};
