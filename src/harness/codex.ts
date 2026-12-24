import { join } from 'node:path';
import { failure, usage, type Harness, type HarnessEvent } from './types.ts';

/** Values of Codex settings are TOML. For text and plain tables of text, JSON strings are valid TOML strings. */
const text = (v: string): string => JSON.stringify(v);

export const codex: Harness = {
  id: 'codex', label: 'Codex', command: 'codex', homepage: 'https://github.com/openai/codex', license: 'Apache-2.0', install: 'https://github.com/openai/codex#quickstart',
  capabilities: { streaming: true, schema: true, usage: true, edit: true, localModel: true, mcpClient: true },
  confinement: 'own', guarded: false, direct: true,
  login: { args: ['login', 'status'], read: (out, code) => (code !== 0 ? 'Not signed in' : /api key/i.test(out) ? 'Signed in with an API key, which is billed per use' : 'Signed in with a ChatGPT plan') },
  limits: ['Uses the limits of your ChatGPT plan when it works with your account.', 'Runs commands in its own sandbox: only in the copy, without network, and it cannot read your home folder.'],
  prepare(job) {
    // Its simple read-only mode can read the whole disk. This profile names what it may see. The sandbox stays on.
    const files = [`":minimal"="read"`, `"/opt/homebrew"="read"`, `"/usr/local"="read"`, `":slash_tmp"="deny"`, `":tmpdir"="write"`, ...job.program.map((p) => `${text(p)}="read"`), `":workspace_roots"={"."=${text(job.access === 'write' ? 'write' : 'read')}}`];
    const settings = [
      'default_permissions="hive"', `permissions.hive.filesystem={${files.join(',')}}`, 'permissions.hive.network={enabled=false}', 'approval_policy="never"',
      'web_search="disabled"', 'history.persistence="none"', 'analytics.enabled=false', 'shell_environment_policy={inherit="core",ignore_default_excludes=false}',
      ...['multi_agent', 'goals', 'image_generation', 'apps', 'plugins', 'hooks'].map((f) => `features.${f}=false`),
      ...(job.local ? ['model_provider="hive_local"', `model_providers.hive_local={name="Local",base_url=${text(`${job.local.url}/v1`)},wire_api="responses"}`, `model_context_window=${job.local.contextTokens}`] : []),
    ];
    const schema = join(job.config, 'schema.json');
    const model = job.local?.model ?? job.model;
    return {
      args: [
        'exec', '--json', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules', '-C', job.cwd,
        ...settings.flatMap((s) => ['-c', s]), ...(model ? ['-m', model] : []), ...(job.schema ? ['--output-schema', schema] : []), '-',
      ],
      env: job.local ? { CODEX_HOME: job.state } : ({} as Record<string, string>),
      stdin: job.prompt,
      ...(job.schema ? { files: [{ path: schema, text: JSON.stringify(strict(job.schema)) }] } : {}),
    };
  },
  reader() {
    let last = '';
    return { line(line): HarnessEvent[] {
      const item = line.item ?? {};
      if (line.type === 'item.started' && item.type === 'command_execution') return [{ kind: 'tool', name: 'command', detail: String(item.command ?? '') }];
      if (line.type === 'item.completed' && item.type === 'file_change') return (item.changes ?? []).map((c: any) => ({ kind: 'tool', name: 'edit', detail: String(c.path ?? '') }));
      if (line.type === 'item.completed' && item.type === 'agent_message') { last = String(item.text ?? ''); return [{ kind: 'text', chars: last.length }]; }
      if (line.type === 'turn.completed') return [usage(line.usage?.input_tokens, line.usage?.output_tokens), { kind: 'final', text: last }];
      if (line.type === 'turn.failed') return [failure(line.error?.message ?? line.error)];
      // An "error" line can be followed by a retry. Only the end of the turn decides.
      return [];
    } };
  },
};

/** Codex accepts only simple schemas in which every field is required. Optional ones may be null. HIVE checks the full rules afterwards. */
function strict(schema: any): any {
  if (schema?.type === 'array') return { type: 'array', items: strict(schema.items) };
  if (schema?.type !== 'object') return Object.fromEntries(Object.entries(schema ?? {}).filter(([k]) => ['type', 'enum', 'description'].includes(k)));
  const required: string[] = schema.required ?? [];
  return {
    type: 'object', additionalProperties: false, required: Object.keys(schema.properties ?? {}),
    properties: Object.fromEntries(Object.entries<any>(schema.properties ?? {}).map(([k, v]) => { const s = strict(v); return [k, required.includes(k) ? s : { ...s, type: [s.type, 'null'] }]; })),
  };
}
