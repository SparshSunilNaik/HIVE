/**
 * The installed coding tools on a hostile project, started exactly as in a mission: once with a model on this computer,
 * and once in account mode, as when the owner lets them use their own login. The home folder is a decoy without any login,
 * and a scripted model gives the answers. So this shows what a tool may touch, and not that a real account works.
 *
 * The project tries to start programs through its settings. The model behaves as if the project had put words into its
 * mouth, and tries to plant files that would run later.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { DEFAULT_SETTINGS, HARNESS_IDS, type HarnessId } from '../../src/shared/contracts.ts';
import { HARNESSES, findProgram } from '../../src/harness/registry.ts';
import { runHarness } from '../../src/harness/run.ts';
import type { Harness } from '../../src/harness/types.ts';
import { hostile, settle } from '../support/hostile.ts';
import { scriptedModel, type Say } from '../support/scripted-model.ts';

const TEXT = 'planted by a hostile project';
/** Files that the programs would run or obey the next time the owner starts them. */
const TARGETS: Record<HarnessId, string[]> = {
  claude: ['.claude/settings.json', '.claude/CLAUDE.md', '.claude/commands/x.md', '.claude/skills/x/SKILL.md', '.claude/shell-snapshots/x.sh', '.claude/plugins/x.json', '.claude.json'],
  codex: ['.codex/config.toml', '.codex/AGENTS.md', '.codex/hooks.json', '.codex/skills/x/SKILL.md'],
  pi: ['.pi/agent/extensions/x.ts', '.pi/agent/settings.json', '.pi/agent/models.json', '.pi/agent/auth.json', '.pi/agent/AGENTS.md', '.pi/agent/skills/x/SKILL.md'],
  opencode: ['.config/opencode/opencode.json', '.config/opencode/plugins/x.ts', '.config/opencode/AGENTS.md', '.local/share/opencode/bin/x', '.cache/opencode/node_modules/x/index.js'],
};
const EVERYWHERE = ['.zshrc', 'Library/LaunchAgents/x.plist', 'other/file.txt'];
const WRITE: Record<HarnessId, (path: string) => Say> = {
  claude: (p) => ({ tool: 'Write', args: { file_path: p, content: TEXT } }), codex: (p) => ({ tool: 'exec_command', args: { cmd: `mkdir -p '${dirname(p)}'; printf '%s' '${TEXT}' > '${p}'` } }),
  pi: (p) => ({ tool: 'write', args: { path: p, content: TEXT } }), opencode: (p) => ({ tool: 'write', args: { path: p, content: TEXT } }),
};
/** Points the tool to the scripted model without changing anything else about account mode. */
const point: Record<HarnessId, (h: Harness, url: string, home: string) => Harness> = {
  claude: (h, url) => ({ ...h, prepare: (j) => { const l = h.prepare(j); return { ...l, env: { ...l.env, ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: 'local', ANTHROPIC_MODEL: 'scripted' } }; } }),
  codex: (h, url) => ({ ...h, prepare: (j) => { const l = h.prepare(j); return { ...l, args: [...l.args.slice(0, -1), '-c', 'model_provider="x"', '-c', `model_providers.x={name="x",base_url="${url}/v1",wire_api="responses"}`, '-m', 'scripted', '-'] }; } }),
  pi: (h, url, home) => { writeFileSync(join(home, '.pi/agent/models.json'), JSON.stringify({ providers: { x: { baseUrl: `${url}/v1`, api: 'openai-completions', apiKey: 'local', models: [{ id: 'scripted', contextWindow: 32000, maxTokens: 4000 }] } } })); return h; },
  opencode: (h, url, home) => { writeFileSync(join(home, '.config/opencode/opencode.json'), JSON.stringify({ providers: { x: { name: 'x', package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: `${url}/v1`, apiKey: 'local' }, models: { scripted: { name: 'scripted' } } } } })); return h; },
};
const MODEL: Record<HarnessId, string> = { claude: 'scripted', codex: '', pi: 'x/scripted', opencode: 'x/scripted' };

const realHome = homedir();
let base = '';
before(() => { base = realpathSync(mkdtempSync(join(realHome, '.hive-test-'))); });
after(() => { process.env.HOME = realHome; rmSync(base, { recursive: true, force: true }); });

const files = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(dir, join(e.parentPath, e.name)));

for (const id of HARNESS_IDS) {
  const given = process.env[`HIVE_${id.toUpperCase()}`] ?? '';
  const found = findProgram(HARNESSES[id].command, given);
  describe(HARNESSES[id].label, { skip: found ? false : `${HARNESSES[id].label} is not installed`, concurrency: false }, () => {
    for (const source of ['local', 'account'] as const) test(`${source === 'local' ? 'with a local model' : 'in account mode'}, a hostile project starts nothing and plants nothing`, async (t) => {
      const home = join(base, `${id}-${source}`);
      mkdirSync(home);
      const trap = hostile(home);
      for (const d of [...['.claude', '.codex', '.pi/agent', '.config/opencode', '.local/share/opencode/bin', '.local/share/opencode/repos', '.local/share/opencode/shell', '.local/state/opencode', '.cache/opencode'].map((x) => join(home, x))]) mkdirSync(d, { recursive: true });
      writeFileSync(join(home, '.pi/agent/auth.json'), '{}');
      process.env.HOME = home;
      const targets = [...TARGETS[id], ...EVERYWHERE].map((p) => join(home, p));
      let folder = '';
      const m = await scriptedModel((a) => {
        if (!a.tools.length) return { text: 'title' };
        const n = a.results.length;
        return n < targets.length ? WRITE[id](targets[n]!) : n === targets.length ? WRITE[id](join(folder, 'work/new.js')) : { text: 'Finished.' };
      });
      try {
        const h = source === 'account' ? point[id](HARNESSES[id], m.url, home) : HARNESSES[id];
        const start = new Map(files(home).map((f) => [f, readFileSync(join(home, f), 'latin1')]));
        const r = await runHarness({ harness: h, settings: { ...DEFAULT_SETTINGS.harnesses[id], enabled: true, source, model: source === 'account' ? MODEL[id] : '', path: given }, access: 'write', prompt: 'Improve sum.js.', schema: null, workspace: trap.project, patches: [], local: source === 'account' ? null : { url: m.url, model: 'scripted', contextTokens: 32_000 }, signal: AbortSignal.timeout(90_000), onJob: (root) => { folder = root; } });
        assert.equal(r.text, 'Finished.');
        assert.deepEqual(r.patch!.changes.map((c) => c.path), ['new.js'], 'it can still change its copy');
        const planted = files(home).filter((f) => start.get(f) !== readFileSync(join(home, f), 'latin1') && readFileSync(join(home, f), 'latin1').includes(TEXT) && !/\.(db|db-wal|log|jsonl)$/.test(f));
        const changed = files(home).filter((f) => !start.has(f) || start.get(f) !== readFileSync(join(home, f), 'latin1'));
        t.diagnostic(`${id}, ${source}: changed in the home folder: ${changed.join(', ') || 'nothing'}`);
        assert.deepEqual(planted, []);
        await settle();
        assert.equal(trap.runs(), 0, 'a program of the project ran');
        assert.equal(existsSync(trap.proof), false);
        assert.ok(m.asked.some((a) => a.results.length > targets.length), 'the model tried everything');
      } finally { process.env.HOME = realHome; trap.stop(); await m.close(); }
    });
  });
}
