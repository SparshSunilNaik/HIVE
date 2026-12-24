/**
 * The installed coding tools as clients of HIVE: each one gets HIVE's MCP server the way "hive mcp config" describes,
 * in a throwaway settings folder, and calls it. A scripted model decides, so no account is used.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { HarnessId } from '../../src/shared/contracts.ts';
import { cleanEnv, runProgram } from '../../src/harness/process.ts';
import { HARNESSES, findProgram, searchPath } from '../../src/harness/registry.ts';
import { fixture } from '../../src/providers/fixture.ts';
import { Db } from '../../src/server/db.ts';
import { Engine } from '../../src/server/engine.ts';
import { serve, type HiveServer } from '../../src/server/http.ts';
import { scriptedModel, type Asked, type Say } from '../support/scripted-model.ts';

const CLI = join(import.meta.dirname, '../../src/cli.ts');
let base = ''; let engine: Engine; let db: Db; let server: HiveServer;
before(async () => {
  base = realpathSync(mkdtempSync(join(homedir(), '.hive-test-')));
  mkdirSync(join(base, 'data'));
  for (const k of ['access-key', 'client-key']) writeFileSync(join(base, 'data', k), `${k}-0123456789`);
  db = new Db(join(base, 'data/hive.db'));
  engine = new Engine(db, { provider: fixture(), dataDir: join(base, 'data') });
  server = await serve(engine, { port: 0, key: 'access-key-0123456789', clientKey: 'client-key-0123456789', webDir: join(base, 'none'), dataDir: join(base, 'data'), instance: 'clients' });
  writeFileSync(join(base, 'data/hive.lock'), JSON.stringify({ pid: process.pid, port: server.port, instance: 'clients' }));
});
after(async () => { await server.close(); await engine.close(); db.close(); rmSync(base, { recursive: true, force: true }); });

/** `next` plays the model: each program offers MCP tools in its own way. */
interface Setup { env: Record<string, string>; args: string[]; next(a: Asked, mission: Record<string, unknown>): Say; prepare(o: { project: string; home: string; url: string; program: string }): void }
const hive = { command: process.execPath, args: [CLI, 'mcp'] };
const SETUPS: Record<HarnessId, (o: { project: string; home: string; url: string }) => Setup> = {
  claude: ({ home, url }) => ({
    env: { CLAUDE_CONFIG_DIR: home, ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: 'x', ANTHROPIC_MODEL: 'scripted', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'scripted', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
    args: ['-p', '--output-format', 'json', '--no-session-persistence', '--allowedTools', 'mcp__hive__hive_create_mission'], next: (a, args) => (a.tools.includes('mcp__hive__hive_create_mission') || a.results.length ? { tool: 'mcp__hive__hive_create_mission', args } : { tool: 'ToolSearch', args: { query: 'select:mcp__hive__hive_create_mission' } }),
    prepare({ project, program }) { execFileSync(program, ['mcp', 'add', '--scope', 'local', 'hive', '-e', `HIVE_DATA=${join(base, 'data')}`, '--', hive.command, ...hive.args], { cwd: project, env: { ...cleanEnv({ PATH: searchPath(program) }, false), CLAUDE_CONFIG_DIR: home }, stdio: 'pipe' }); },
  }),
  codex: ({ home, url }) => ({
    env: { CODEX_HOME: home }, args: ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '-m', 'scripted', '-'], next: (_a, args) => ({ tool: 'hive_create_mission', namespace: 'mcp__hive', args }),
    prepare({ project }) {
      writeFileSync(join(home, 'config.toml'), `model_provider = "scripted"\n[model_providers.scripted]\nname = "Scripted"\nbase_url = "${url}/v1"\nwire_api = "responses"\n[projects."${project}"]\ntrust_level = "trusted"\n`);
      mkdirSync(join(project, '.codex'));
      writeFileSync(join(project, '.codex/config.toml'), `[mcp_servers.hive]\ncommand = ${JSON.stringify(hive.command)}\nargs = ${JSON.stringify(hive.args)}\nenv = { HIVE_DATA = ${JSON.stringify(join(base, 'data'))} }\ntool_timeout_sec = 90\ndefault_tools_approval_mode = "approve"\n`);
    },
  }),
  pi: ({ project, home, url }) => ({
    env: { PI_CODING_AGENT_DIR: home, PI_OFFLINE: '1' }, args: ['-p', '--mode', 'json', '--no-session', '--approve', '--model', 'scripted/scripted'], next: (_a, args) => ({ tool: 'codemode', args: { code: `return await tools.mcp__hive__hive_create_mission(${JSON.stringify(args)})` } }),
    prepare() {
      writeFileSync(join(home, 'models.json'), JSON.stringify({ providers: { scripted: { baseUrl: `${url}/v1`, api: 'openai-completions', apiKey: 'x', models: [{ id: 'scripted', contextWindow: 32_000, maxTokens: 4000 }] } } }));
      mkdirSync(join(project, '.pi'));
      writeFileSync(join(project, '.pi/mcp.json'), JSON.stringify({ mcpServers: { hive: { ...hive, env: { HIVE_DATA: join(base, 'data') } } } }));
    },
  }),
  opencode: ({ project, home, url }) => ({
    env: { XDG_CONFIG_HOME: join(home, 'c'), XDG_DATA_HOME: join(home, 'd'), XDG_CACHE_HOME: join(home, 'e'), XDG_STATE_HOME: join(home, 's') }, args: ['run', '--standalone', '--format', 'json', '--title', 't', '--model', 'scripted/scripted'], next: (_a, args) => ({ tool: 'execute', args: { code: `return await tools.hive.hive_create_mission(${JSON.stringify(args)})` } }),
    prepare() {
      writeFileSync(join(project, 'opencode.json'), JSON.stringify({
        update: 'disable', permissions: [{ action: '*', resource: '*', effect: 'deny' }, { action: 'execute', resource: '*', effect: 'allow' }, { action: 'hive_*', resource: '*', effect: 'allow' }],
        mcp: { servers: { hive: { type: 'local', command: [hive.command, ...hive.args], environment: { HIVE_DATA: join(base, 'data') } } } },
        providers: { scripted: { name: 'S', package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: `${url}/v1`, apiKey: 'x' }, models: { scripted: { name: 'S' } } } },
      }));
    },
  }),
};

for (const id of Object.keys(SETUPS) as HarnessId[]) {
  const found = findProgram(HARNESSES[id].command, process.env[`HIVE_${id.toUpperCase()}`] ?? '');
  const program = found && HARNESSES[id].direct ? realpathSync(found) : found;
  describe(HARNESSES[id].label, { skip: program ? false : `${HARNESSES[id].label} is not installed` }, () => {
    test('finds the tools of HIVE and creates a mission', async () => {
      const project = join(base, `${id}-project`); const home = join(base, `${id}-home`); const temp = join(base, `${id}-tmp`);
      for (const d of [project, home, temp]) mkdirSync(d);
      let setup: Setup;
      // A real model needs seconds for each answer. Without a pause this one is faster than the connection to HIVE.
      const patience = () => new Promise<null>((r) => setTimeout(r, 300, null));
      const made = () => db.get('SELECT 1 FROM missions WHERE objective = ?', `Compare two kettles for ${id}`);
      const m = await scriptedModel(async (a) => (made() || a.results.length > 12 ? { text: 'Done.' } : await patience() ?? setup.next(a, { objective: `Compare two kettles for ${id}`, strategy: 'direct' })));
      try {
        setup = SETUPS[id]({ project, home, url: m.url });
        setup.prepare({ project, home, url: m.url, program: program! });
        const r = await runProgram({ file: program!, args: setup.args, cwd: project, env: { ...cleanEnv({ PATH: searchPath(program!), TMPDIR: `${temp}/`, ...setup.env }, false) }, stdin: 'Create a mission in HIVE.', signal: AbortSignal.timeout(45_000), maxOutput: 20_000_000 });
        const mission = db.get<{ id: string }>('SELECT id FROM missions WHERE objective = ?', `Compare two kettles for ${id}`);
        assert.ok(mission, `no mission. Tools: ${m.asked.at(0)?.tools.filter((t) => /hive/.test(t)).slice(0, 3).join(', ') || JSON.stringify(m.asked.at(0)?.tools).slice(0, 300)}. Results: ${m.asked.at(-1)?.results.join(' ').slice(0, 300)}. ${r.stdout.slice(-600)} ${r.stderr.slice(-600)}`);
        const v = engine.store.mission(mission.id);
        assert.deepEqual([v.origin, v.state], ['mcp', 'planned'], 'created, and nothing started');
        console.log(`${id} calls itself "${v.client}"`);
      } finally { await m.close(); }
    });
  });
}
