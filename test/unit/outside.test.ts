/** What other programs can and cannot do: the API for programs, the MCP server and the command line. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { DEFAULT_SETTINGS, VERSION } from '../../src/shared/contracts.ts';
import { clientGuide } from '../../src/clients.ts';
import { MCP_TOOLS } from '../../src/mcp.ts';
import { advise } from '../../src/server/advise.ts';
import { Db } from '../../src/server/db.ts';
import { Engine } from '../../src/server/engine.ts';
import { serve, type HiveServer } from '../../src/server/http.ts';
import { fixture } from '../../src/providers/fixture.ts';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { FAKE } from './projects.ts';
import { until } from './helpers.ts';

const CLI = join(import.meta.dirname, '../../src/cli.ts');
let dir = ''; let folder = ''; let engine: Engine; let db: Db; let server: HiveServer;
before(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'hive-test-')));
  folder = join(dir, 'allowed');
  for (const d of ['data', 'allowed', 'private']) { mkdirSync(join(dir, d)); writeFileSync(join(dir, d, 'sum.js'), 'export const add = (a, b) => a - b;\n'); }
  for (const k of ['access-key', 'client-key']) writeFileSync(join(dir, 'data', k), `${k}-0123456789`);
  db = new Db(join(dir, 'data/hive.db'));
  engine = new Engine(db, { provider: fixture(), dataDir: join(dir, 'data'), retryBaseMs: 10 });
  engine.saveSettings({ ...engine.settings, pauseOnPressure: false, workspaces: [folder], harnesses: { ...DEFAULT_SETTINGS.harnesses, claude: { ...DEFAULT_SETTINGS.harnesses.claude, enabled: true, source: 'account', model: 'fix', path: FAKE } } });
  server = await serve(engine, { port: 0, key: 'access-key-0123456789', clientKey: 'client-key-0123456789', webDir: join(dir, 'none'), dataDir: join(dir, 'data'), instance: 'test' });
  writeFileSync(join(dir, 'data/hive.lock'), JSON.stringify({ pid: process.pid, port: server.port, instance: 'test' }));
});
after(async () => { await server.close(); await engine.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

const api = async (key: 'access' | 'client', method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(`http://127.0.0.1:${server.port}${path}`, { method, headers: { authorization: `Bearer ${key}-key-0123456789`, 'content-type': 'application/json', ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json() as any };
};
const create = (more: object = {}) => api('client', 'POST', '/api/v1/missions', { objective: 'Compare two kettles', strategy: 'direct', ...more }, { 'x-hive-client': 'Tester <b>', 'x-hive-via': 'mcp' });

describe('the client key', () => {
  test('opens nothing but version 1 of the API', async () => {
    for (const [m, p] of [['GET', '/api/snapshot'], ['PUT', '/api/settings'], ['GET', '/api/stream'], ['POST', '/api/emergency-stop'], ['GET', '/api/journal'], ['POST', '/api/backups']] as const) assert.equal((await api('client', m, p, m === 'GET' ? undefined : {})).status, 403, p);
    assert.equal((await api('client', 'GET', '/api/v1/status')).status, 200);
    assert.equal((await fetch(`http://127.0.0.1:${server.port}/api/v1/status`)).status, 401);
    assert.equal((await api('client', 'GET', '/api/v1/status', undefined, { origin: 'http://evil.example' })).status, 403);
  });
  test('sees only missions of programs', async () => {
    const mine = await engine.create({ objective: 'My private plan', strategy: 'direct' });
    const { body } = await create();
    assert.equal(engine.store.mission(body.id).client, 'Tester b');
    const list = (await api('client', 'GET', '/api/v1/missions')).body.missions.map((m: any) => m.id);
    assert.ok(list.includes(body.id) && !list.includes(mine.id));
    for (const rest of ['', '/tasks', '/artifacts', '/checks', '/agents', '/export']) assert.equal((await api('client', 'GET', `/api/v1/missions/${mine.id}${rest}`)).status, 404, rest);
    assert.equal((await api('client', 'POST', `/api/v1/missions/${mine.id}/cancel`, {})).status, 404);
    assert.ok((await api('access', 'GET', '/api/v1/missions')).body.missions.some((m: any) => m.id === mine.id));
  });
  test('asks for a start, and the owner gives it', async () => {
    const { body: m } = await create();
    assert.equal((await api('client', 'POST', `/api/v1/missions/${m.id}/start`, { plan_hash: 'wrong' })).status, 409);
    const asked = (await api('client', 'POST', `/api/v1/missions/${m.id}/start`, { plan_hash: m.plan_hash, permissions: m.permissions })).body;
    assert.deepEqual([asked.state, asked.waiting_for_owner], ['planned', true]);
    const waiting = api('client', 'GET', `/api/v1/missions/${m.id}?wait=20`);
    const plan = engine.store.mission(m.id);
    engine.start(m.id, plan.planHash!, plan.requiredScopes);
    assert.equal((await waiting).body.state, 'completed');
  });
  test('names only folders that the owner has listed', async () => {
    const ask = (workspace: string) => create({ template: 'folder', strategy: undefined, objective: 'Survey', workspace });
    assert.equal((await ask(folder)).status, 200);
    for (const w of [join(dir, 'private'), join(folder, '../private'), `${folder}-other`, dir]) assert.notEqual((await ask(w)).status, 200, w);
    assert.match((await ask(join(dir, 'private'))).body.error.message, /owner can allow it/);
  });
  test('cannot raise the limits of the owner or send text to another computer', async () => {
    const { body } = await create({ budget: { maxModelCalls: 2000, maxHarnessRuns: 60, maxParallel: 1 }, allowRemoteDraft: true });
    const m = engine.store.mission(body.id);
    assert.deepEqual([m.budget.maxModelCalls, m.budget.maxHarnessRuns, m.budget.maxParallel], [engine.settings.budget.maxModelCalls, engine.settings.budget.maxHarnessRuns, 1]);
  });
  test('cannot resume what the owner has paused', async () => {
    const { body: m } = await create({ template: 'demo-festival', strategy: undefined });
    const plan = engine.store.mission(m.id);
    engine.start(m.id, plan.planHash!, plan.requiredScopes);
    engine.pause(m.id);
    assert.equal((await api('client', 'POST', `/api/v1/missions/${m.id}/resume`, {})).status, 403);
    engine.resume(m.id);
    assert.equal((await api('client', 'POST', `/api/v1/missions/${m.id}/pause`, {})).body.state, 'paused');
    assert.equal((await api('client', 'POST', `/api/v1/missions/${m.id}/resume`, {})).body.state, 'running');
    assert.equal((await api('client', 'POST', `/api/v1/missions/${m.id}/cancel`, {})).body.state, 'cancelled');
  });
  test('inside a mission, even the key of the owner gives only the rights of a program', async () => {
    const parent = await engine.create({ objective: 'The outer work', strategy: 'direct' });
    const headers = { 'x-hive-lineage': `${parent.id}:0` };
    assert.equal((await api('access', 'GET', `/api/v1/missions/${parent.id}`, undefined, headers)).status, 404);
    const child = (await api('access', 'POST', '/api/v1/missions', { objective: 'Inner work', strategy: 'direct' }, headers)).body;
    assert.equal(child.parent, parent.id);
    const again = await api('access', 'POST', '/api/v1/missions', { objective: 'Deeper', strategy: 'direct' }, { 'x-hive-lineage': `${child.id}:1` });
    assert.deepEqual([again.status, /without end/.test(again.body.error.message)], [429, true]);
  });
  test('gets clear errors for wrong requests', async () => {
    assert.match((await create({ surprise: 1 })).body.error.message, /not a known field/);
    assert.equal((await create({ crew: ['bash'] })).status, 400);
    assert.equal((await api('client', 'DELETE', '/api/v1/missions')).status, 400);
    assert.equal((await api('client', 'GET', '/api/v1/nothing')).status, 404);
  });
});

// ── MCP ──────────────────────────────────────────────────────────────────

function mcp(env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [CLI, 'mcp'], { env: { ...process.env, HIVE_DATA: join(dir, 'data'), HIVE_LINEAGE: '', ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  const got: any[] = []; let rest = ''; let errors = '';
  child.stdout.on('data', (d) => { rest += d; for (let i = rest.indexOf('\n'); i >= 0; i = rest.indexOf('\n')) { got.push(JSON.parse(rest.slice(0, i))); rest = rest.slice(i + 1); } });
  child.stderr.on('data', (d) => { errors += d; });
  let n = 0;
  const send = (v: unknown) => child.stdin.write(`${typeof v === 'string' ? v : JSON.stringify(v)}\n`);
  const ask = async (method: string, params?: object) => { const id = ++n; send({ jsonrpc: '2.0', id, method, params }); await until(() => got.some((m) => m.id === id), 15_000); return got.find((m) => m.id === id); };
  const tool = async (name: string, args: object = {}) => { const r = (await ask('tools/call', { name, arguments: args })).result; return { error: r.isError ? JSON.parse(r.content[0].text).error : null, value: r.structuredContent }; };
  return { child, got, send, ask, tool, errors: () => errors, end: () => new Promise<number | null>((resolve) => { child.on('close', resolve); child.stdin.end(); }) };
}

describe('the MCP server', () => {
  test('introduces itself and describes every tool', async () => {
    const s = mcp();
    const hello = (await s.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'tester', version: '1' } })).result;
    assert.equal(hello.protocolVersion, '2025-06-18');
    s.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const { tools } = (await s.ask('tools/list')).result;
    assert.equal(tools.length, MCP_TOOLS.length);
    for (const t of tools) {
      assert.match(t.name, /^hive_[a-z_]+$/);
      assert.ok(t.description.length > 20 && t.inputSchema.type === 'object' && t.inputSchema.additionalProperties === false && t.outputSchema.type === 'object');
      assert.doesNotMatch(t.name, /shell|exec\b|command|approve/);
    }
    assert.equal((await s.ask('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-11-25');
    assert.equal(await s.end(), 0);
    assert.equal(s.errors(), '');
  });
  test('takes a mission from the idea to the checked result', async () => {
    const s = mcp();
    await s.ask('initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'tester', title: 'Test Client' } });
    assert.ok((await s.tool('hive_recommend', { objective: 'Which kettle is better, A or B?' })).value.why.length);
    const args = { objective: 'Compare two kettles', strategy: 'pipeline', inputs: [{ name: 'notes.txt', text: 'Kettle A boils in 2 minutes.' }] };
    assert.ok((await s.tool('hive_preview_mission', args)).value.tasks.length > 1);
    const m = (await s.tool('hive_create_mission', args)).value;
    assert.equal(engine.store.mission(m.id).client, 'Test Client');
    assert.equal((await s.tool('hive_start_mission', { mission_id: m.id, plan_hash: m.plan_hash })).value.waiting_for_owner, true);
    const plan = engine.store.mission(m.id);
    engine.start(m.id, plan.planHash!, plan.requiredScopes);
    assert.equal((await s.tool('hive_get_mission', { mission_id: m.id, wait_seconds: 20 })).value.state, 'completed');
    const { tasks } = (await s.tool('hive_list_tasks', { mission_id: m.id })).value;
    assert.ok((await s.tool('hive_get_task', { mission_id: m.id, task_id: tasks[0].id })).value.attempts.length);
    assert.ok((await s.tool('hive_list_agents', { mission_id: m.id })).value.agents.length);
    assert.ok(Array.isArray((await s.tool('hive_get_verification', { mission_id: m.id })).value.checks));
    const { artifacts } = (await s.tool('hive_get_artifacts', { mission_id: m.id })).value;
    assert.ok((await s.tool('hive_get_artifacts', { mission_id: m.id, artifact_id: artifacts.at(-1).id })).value.text);
    assert.match((await s.tool('hive_export_mission', { mission_id: m.id })).value.text, /What was checked/);
    assert.equal((await s.tool('hive_export_mission', { mission_id: m.id, format: 'patch' })).error.code, 'not_found');
    await s.end();
  });
  test('refuses wrong input and survives damaged messages', async () => {
    const s = mcp();
    s.send('{ this is not json');
    s.send([]);
    s.send({ jsonrpc: '2.0', id: 'x', method: 'resources/list' });
    await until(() => s.got.length === 3, 8000);
    assert.deepEqual(s.got.map((g) => g.error.code).sort(), [-32700, -32601, -32600].sort());
    assert.equal((await s.tool('hive_get_mission', { mission_id: '../../settings' })).error.code, 'invalid_input');
    assert.equal((await s.tool('hive_get_mission', { mission_id: 'msn_0000000000000000' })).error.code, 'not_found');
    assert.equal((await s.tool('hive_create_mission', { objective: 'x'.repeat(5000) })).error.code, 'invalid_input');
    assert.equal((await s.tool('hive_create_mission', { objective: 'hello', budget: {} })).error.code, 'invalid_input');
    assert.equal((await s.ask('tools/call', { name: 'run_shell', arguments: {} })).error.code, -32602);
    assert.equal(await s.end(), 0);
  });
  test('ends quickly when its client goes away, even while it waits', async () => {
    const s = mcp();
    const m = (await s.tool('hive_create_mission', { template: 'demo-festival', objective: 'A long festival' })).value;
    const plan = engine.store.mission(m.id);
    engine.start(m.id, plan.planHash!, plan.requiredScopes);
    s.send({ jsonrpc: '2.0', id: 99, method: 'tools/call', params: { name: 'hive_get_mission', arguments: { mission_id: m.id, wait_seconds: 50 } } });
    await new Promise((r) => setTimeout(r, 200));
    const from = Date.now();
    await s.end();
    assert.ok(Date.now() - from < 5000);
    engine.cancel(m.id);
  });
  test('says so when HIVE is not running', async () => {
    const s = mcp({ HIVE_DATA: join(dir, 'private') });
    assert.deepEqual([(await s.tool('hive_status')).error.code], ['not_running']);
    await s.end();
  });
});

// ── Command line ─────────────────────────────────────────────────────────

const hive = (args: string[], env: Record<string, string> = {}): Promise<{ code: number | null; out: string; err: string }> => new Promise((resolve) => {
  const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, HIVE_DATA: join(dir, 'data'), HIVE_LINEAGE: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { err += d; });
  child.on('close', (code) => resolve({ code, out, err }));
});

describe('the command line', { concurrency: 4 }, () => {
  test('runs a whole mission, and a script has to wait for the owner', async () => {
    writeFileSync(join(dir, 'notes.txt'), 'Kettle A boils in 2 minutes.');
    const made = JSON.parse((await hive(['mission', 'create', 'Compare kettles', '-s', 'pipeline', '-i', join(dir, 'notes.txt'), '--accept', 'Names one kettle', '--json'])).out);
    const asked = await hive(['mission', 'start', made.id, '--json']);
    assert.equal(asked.code, 4);
    assert.equal(JSON.parse(asked.out).waiting_for_owner, true);
    const waiting = hive(['mission', 'status', made.id, '--wait']);
    const plan = engine.store.mission(made.id);
    engine.start(made.id, plan.planHash!, plan.requiredScopes);
    const done = await waiting;
    assert.equal(done.code, 0, done.err);
    assert.match(done.out, /completed/);
    const target = join(dir, 'report.md');
    assert.equal((await hive(['mission', 'export', made.id, '--out', target])).code, 0);
    assert.match(readFileSync(target, 'utf8'), /What was checked/);
    const twice = await hive(['mission', 'export', made.id, '--out', target]);
    assert.deepEqual([twice.code, /does not overwrite/.test(twice.err)], [1, true]);
  });
  test('shows a preview with tools and permissions', async () => {
    const r = await hive(['mission', 'preview', 'Fix the add function', '-t', 'change', '-f', folder, '--tool', 'claude', '--review', 'none']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /Claude Code, files: may change a copy/);
    assert.match(r.out, /Permissions: compute, harness\.claude, workspace\.copy/);
  });
  test('uses clear exit codes', async () => {
    const codes = await Promise.all([hive(['dance']), hive(['mission', 'start', 'x']), hive(['mission', 'create']), hive(['status', '--nonsense']), hive(['status'], { HIVE_DATA: join(dir, 'private') }), hive(['mission', 'status', 'msn_0000000000000000']), hive(['mission', 'list'], { HIVE_DATA: join(dir, 'private') }), hive(['--version']), hive(['help'])]);
    assert.deepEqual(codes.map((c) => c.code), [2, 2, 2, 2, 3, 1, 3, 0, 0]);
  });
  test('prints no keys, whatever is asked', async () => {
    const all = await Promise.all([['status'], ['status', '--json'], ['doctor'], ['doctor', '--json'], ['executors', 'list'], ['executors', 'inspect', 'claude', '--json'], ['mission', 'list', '--json'], ...['claude', 'codex', 'pi', 'opencode', 'other'].map((c) => ['mcp', 'config', c])].map((a) => hive(a)));
    for (const r of all) { assert.doesNotMatch(r.out + r.err, /-key-0123456789/); assert.ok(r.out.length > 20); }
  });
  test('the "hive" file works through a link', () => {
    spawnSync('ln', ['-s', join(import.meta.dirname, '../../hive'), join(dir, 'link')]);
    assert.match(spawnSync(join(dir, 'link'), ['--version'], { encoding: 'utf8' }).stdout, /^\d+\.\d+\.\d+/);
  });
});

test('the version is the same everywhere', () => {
  const json = (f: string) => JSON.parse(readFileSync(join(import.meta.dirname, '../..', f), 'utf8'));
  assert.deepEqual([json('package.json').version, json('package-lock.json').version], [VERSION, VERSION]);
});

test('the setup texts name real files and change nothing', () => {
  const before = existsSync(join(dir, '.mcp.json'));
  for (const c of ['claude', 'codex', 'pi', 'opencode', 'other']) {
    const text = clientGuide(c)!;
    assert.ok(text.includes(CLI) && text.includes(process.execPath), c);
    assert.doesNotMatch(text, /--scope user|-g\b|~\/\./);
  }
  assert.equal(clientGuide('nobody'), null);
  assert.equal(existsSync(join(dir, '.mcp.json')), before);
  assert.ok(statSync(CLI).isFile());
});

test('a suggestion explains itself and follows the situation', () => {
  const kind = (q: Parameters<typeof advise>[1]) => { const a = advise(null, q); assert.ok(a.why.length); return a.template ?? a.strategy; };
  assert.equal(kind({ objective: 'What is 12 * 7?' }), 'direct');
  assert.equal(kind({ objective: 'Compare a wiki with a shared document for our team notes' }), 'competing');
  assert.equal(kind({ objective: 'What changed?', inputs: [{ name: 'a', text: 'x'.repeat(9000) }] }), 'documents');
  assert.equal(kind({ objective: 'Fix the bug in the add function', workspace: '/w', tools: ['claude'] }), 'change');
  assert.equal(kind({ objective: 'Review the code for security problems', workspace: '/w', tools: ['claude'] }), 'inspect');
  assert.equal(kind({ objective: 'Fix the bug in the add function', workspace: '/w' }), 'folder');
  assert.match(advise(null, { objective: 'Fix the bug in the add function', workspace: '/w' }).but.join(' '), /turn on a coding tool/);
});
