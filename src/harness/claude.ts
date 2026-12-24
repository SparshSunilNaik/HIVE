import { join } from 'node:path';
import { failure, usage, type Harness, type HarnessEvent } from './types.ts';

const TOOLS = { none: '', read: 'Read,Grep,Glob', write: 'Read,Grep,Glob,Edit,Write' } as const;

export const claude: Harness = {
  id: 'claude', label: 'Claude Code', command: 'claude', homepage: 'https://code.claude.com/docs', license: 'Proprietary (Anthropic)', install: 'https://code.claude.com/docs/en/setup',
  capabilities: { streaming: true, schema: true, usage: true, edit: true, localModel: true, mcpClient: true },
  confinement: 'own', guarded: true,
  login: {
    args: ['auth', 'status'],
    read(out, code) {
      try {
        const v = JSON.parse(out);
        // The answer also names the person. Only the kind of login is kept.
        return v.loggedIn ? (v.subscriptionType ? 'Signed in with a subscription' : v.authMethod === 'claude.ai' ? 'Signed in with a Claude account' : 'Signed in with an API key, which is billed per use') : 'Not signed in';
      } catch { return code === 0 ? 'Signed in' : 'Not signed in'; }
    },
  },
  limits: ['Uses the limits of your Claude plan when it works with your account.', 'Has no shell here, so it cannot run tests itself.'],
  prepare(job) {
    return {
      args: [
        '-p', '--output-format', 'stream-json', '--verbose', '--no-session-persistence',
        // No commands, no web, no personal or project settings, and file tools only inside the working folder.
        '--restricted', '--strict-mcp-config', '--disable-slash-commands', '--no-chrome',
        '--tools', TOOLS[job.access], '--permission-mode', job.access === 'write' ? 'acceptEdits' : 'dontAsk',
        ...(job.model && !job.local ? ['--model', job.model] : []),
        ...(job.schema ? ['--json-schema', JSON.stringify(job.schema)] : []),
      ],
      env: {
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_TMPDIR: job.tmp,
        ...(job.local ? { CLAUDE_CONFIG_DIR: job.state, ANTHROPIC_BASE_URL: job.local.url, ANTHROPIC_AUTH_TOKEN: 'local', ANTHROPIC_MODEL: job.local.model, ANTHROPIC_DEFAULT_HAIKU_MODEL: job.local.model } : {}),
      },
      stdin: job.prompt,
      // Only its login. Settings, hooks, plugins and shell snapshots would run later, outside the sandbox.
      ...(job.local ? {} : { own: { read: [`${join(job.home, '.claude/.credentials.json')}*`, join(job.home, '.claude.json'), join(job.home, 'Library/Keychains')], write: [`${join(job.home, '.claude/.credentials.json')}*`, join(job.home, '.claude.lock')] } }),
    };
  },
  reader() {
    return { line(line): HarnessEvent[] {
      if (line.type === 'system' && line.subtype === 'init') return typeof line.model === 'string' ? [{ kind: 'model', name: line.model }] : [];
      if (line.type === 'assistant') {
        return (line.message?.content ?? []).flatMap((c: any): HarnessEvent[] => (c.type === 'text' ? [{ kind: 'text', chars: String(c.text).length }] : c.type === 'tool_use' ? [{ kind: 'tool', name: String(c.name), detail: String(c.input?.file_path ?? c.input?.pattern ?? '') }] : []));
      }
      // The type field is missing in some versions, so the shape decides.
      if (line.type === 'result' || (line.subtype && 'is_error' in line)) {
        const u = line.usage ?? {};
        const spent = usage(u.input_tokens, u.output_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens);
        if (line.is_error || line.subtype !== 'success') return [spent, failure(line.result ?? line.errors ?? line.subtype)];
        return [spent, { kind: 'final', text: line.structured_output ? JSON.stringify(line.structured_output) : String(line.result ?? '') }];
      }
      return [];
    } };
  },
};
