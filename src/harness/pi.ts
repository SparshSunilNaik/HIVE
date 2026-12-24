import { join } from 'node:path';
import { failure, usage, type Harness, type HarnessEvent } from './types.ts';

const TOOLS = { read: 'read,grep,find,ls', write: 'read,grep,find,ls,edit,write' } as const;

/** Pi by Earendil Works (npm package @earendil-works/pi-coding-agent, formerly badlogic/pi-mono). */
export const pi: Harness = {
  id: 'pi', label: 'Pi', command: 'pi', homepage: 'https://github.com/earendil-works/pi', license: 'MIT', install: 'https://github.com/earendil-works/pi#readme',
  capabilities: { streaming: true, schema: false, usage: true, edit: true, localModel: true, mcpClient: true },
  confinement: 'guard', guarded: true,
  limits: ['Has no permission system of its own. HIVE runs it only inside the macOS sandbox.', 'With your account, HIVE does not let it change its login file, because Pi can start programs from there. When the login has to be renewed, open Pi yourself.', 'Has no shell here, so it cannot run tests itself.'],
  prepare(job) {
    return {
      args: [
        '-p', '--mode', 'json', '--no-session', '--no-approve', '--no-extensions', '--no-mcp', '--no-skills', '--no-prompt-templates', '--no-context-files',
        ...(job.access === 'none' ? ['--no-tools'] : ['--tools', TOOLS[job.access]]),
        ...(job.local ? ['--model', `hive-local/${job.local.model}`] : job.model ? ['--model', job.model] : []),
      ],
      env: { PI_OFFLINE: '1', ...(job.local ? { PI_CODING_AGENT_DIR: job.state } : {}) },
      stdin: job.prompt,
      ...(job.local
        ? { files: [{ path: join(job.state, 'models.json'), text: JSON.stringify({ providers: { 'hive-local': { baseUrl: `${job.local.url}/v1`, api: 'openai-completions', apiKey: 'local', models: [{ id: job.local.model, contextWindow: job.local.contextTokens, maxTokens: Math.min(8192, Math.floor(job.local.contextTokens / 2)) }] } } }) }] }
        // Even its login file can name a program to start, so Pi may write nothing but the lock.
        : { own: { read: ['auth.json', 'models.json', 'settings.json'].map((f) => join(job.home, '.pi/agent', f)), write: [join(job.home, '.pi/agent/auth.json.lock')] } }),
    };
  },
  reader() {
    let last = '';
    let stopped: string | null = null;
    let problem: unknown;
    let prompt = 0;
    let completion = 0;
    return { line(line): HarnessEvent[] {
      if (line.type === 'message_end' && line.message?.role === 'assistant') {
        const m = line.message;
        last = (m.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
        stopped = m.stopReason ?? null;
        problem = m.errorMessage;
        const u = m.usage ?? {};
        prompt += (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
        completion += u.output ?? 0;
        return [{ kind: 'text', chars: last.length }, ...(m.model ? [{ kind: 'model' as const, name: String(m.model) }] : [])];
      }
      if (line.type === 'tool_execution_start') return [{ kind: 'tool', name: String(line.toolName), detail: String(line.args?.path ?? line.args?.pattern ?? '') }];
      if (line.type === 'agent_settled') {
        const spent = usage(prompt, completion);
        return stopped === 'error' || stopped === 'aborted' || line.aborted ? [spent, failure(problem ?? stopped)] : [spent, { kind: 'final', text: last }];
      }
      return [];
    } };
  },
};
