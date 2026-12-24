import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_SETTINGS, type CreateMission, type HarnessSettings, type Mission, type TaskSpec } from '../../src/shared/contracts.ts';
import { guardAvailable } from '../../src/harness/guard.ts';
import { startedAt } from '../../src/harness/process.ts';
import { openJob } from '../../src/harness/workspace.ts';
import { Db } from '../../src/server/db.ts';
import type { Engine } from '../../src/server/engine.ts';
import { validatePlan } from '../../src/server/graph.ts';
import { fileTask, launch, setup, simTask, tempDir, until } from './helpers.ts';
import { CODE, FAKE, code, decoy, project } from './projects.ts';

const mac = { skip: guardAvailable() ? false : 'needs the macOS sandbox' };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const tools = (model: string, more: Partial<HarnessSettings> = {}) => ({ harnesses: { ...DEFAULT_SETTINGS.harnesses, claude: { ...DEFAULT_SETTINGS.harnesses.claude, enabled: true, source: 'account' as const, model, path: FAKE, ...more } } });
async function go(engine: Engine, request: Partial<CreateMission> & { objective: string }): Promise<Mission> {
  const m = await engine.create(request as CreateMission);
  engine.start(m.id, m.planHash!, m.requiredScopes);
  return engine.finished(m.id, true);
}
const deliverableOf = (engine: Engine, id: string) => { const a = engine.detail(id).artifacts.find((x) => x.kind === 'deliverable'); return a ? engine.store.content(id, a.id).text : ''; };
const CHANGE = { template: 'change', objective: 'Make add really add.', crew: ['claude' as const], reviewer: null };

test('a change is proposed, tested in a fresh copy, reviewed and handed over as a patch', mac, async (t) => {
  const dir = project(t);
  const { engine, events } = setup(t, { settings: tools('fix') });
  const m = await go(engine, { ...CHANGE, workspace: dir, reviewer: 'claude', testCommand: 'node check.js' });
  assert.equal(m.state, 'completed', m.error ?? '');
  assert.equal(m.outcome, 'tested');
  assert.deepEqual(m.requiredScopes, ['command.run', 'compute', 'harness.claude', 'workspace.copy']);
  assert.equal(m.usage.harnessRuns, 2);
  assert.equal(m.usage.harnessTokens, 2100);
  assert.equal(m.usage.modelCalls, 0);
  assert.equal(readFileSync(join(dir, 'sum.js'), 'utf8'), CODE, 'the original is unchanged');
  const text = deliverableOf(engine, m.id);
  assert.match(text, /Before the change: "node check\.js" failed/);
  assert.match(text, /With the change: "node check\.js" passed/);
  const pick = engine.detail(m.id).tasks.find((x) => x.key === 'pick')!;
  writeFileSync(join(dir, '../c.patch'), JSON.parse(engine.store.content(m.id, pick.artifactId!).text).patch);
  execFileSync('git', ['-C', dir, 'apply', join(dir, '../c.patch')]);
  assert.match(readFileSync(join(dir, 'sum.js'), 'utf8'), /a \+ b/);
  assert.deepEqual(events(m.id).filter((e) => e.type.startsWith('tool.')).map((e) => e.type), ['tool.started', 'tool.ended', 'tool.started', 'tool.ended']);
  assert.equal(engine.db.all('SELECT * FROM jobs').length, 0);
});

test('a failed test goes back to the author, who hears why', mac, async (t) => {
  const { engine } = setup(t, { settings: tools('learns') });
  const m = await go(engine, { ...CHANGE, workspace: project(t), testCommand: 'node check.js' });
  assert.deepEqual([m.state, m.outcome, m.usage.replans], ['completed', 'tested', 1]);
});

test('a change that never passes is not presented as a success', mac, async (t) => {
  const { engine } = setup(t, { settings: tools('wrong') });
  const m = await go(engine, { ...CHANGE, workspace: project(t), testCommand: 'node check.js' });
  assert.deepEqual([m.state, m.outcome], ['completed', 'disputed']);
  assert.match(deliverableOf(engine, m.id), /failed with code 1/);
});

test('a change that removes the tests is pointed out', mac, async (t) => {
  const { engine } = setup(t, { settings: tools('remove') });
  const m = await go(engine, { ...CHANGE, workspace: project(t), testCommand: 'node sum.js' });
  assert.match(deliverableOf(engine, m.id), /changes files that test the project.*check\.js/);
});

test('among several changes the one that passes is chosen', mac, async (t) => {
  const { engine } = setup(t, { settings: tools('fix') });
  const m = await go(engine, { ...CHANGE, crew: ['claude', 'claude'], workspace: project(t), testCommand: 'node check.js' });
  assert.deepEqual([m.state, m.outcome, m.usage.harnessRuns], ['completed', 'tested', 2]);
  assert.match(deliverableOf(engine, m.id), /All proposals/);
});

test('without a test command the result says that nothing was shown', async (t) => {
  const { engine } = setup(t, { settings: tools('fix') });
  const m = await go(engine, { ...CHANGE, workspace: project(t) });
  assert.deepEqual([m.state, m.outcome], ['completed', 'unverified']);
  assert.match(deliverableOf(engine, m.id), /nothing shows that it works/);
});

test('a tool that changes nothing, or adds a link, fails', async (t) => {
  for (const [model, why] of [['nothing', /changed no file/], ['link', /link/]] as const) {
    const { engine } = setup(t, { settings: tools(model) });
    const m = await go(engine, { ...CHANGE, workspace: project(t) });
    assert.equal(m.state, 'failed');
    assert.match(m.error!, why);
  }
});

test('settings of tools never travel in a patch', async (t) => {
  const { engine } = setup(t, { settings: tools('settings') });
  const m = await go(engine, { ...CHANGE, workspace: project(t) });
  const task = engine.detail(m.id).tasks.find((x) => x.key === 'propose-1')!;
  assert.deepEqual(JSON.parse(engine.store.content(m.id, task.artifactId!).text).changes.map((c: { path: string }) => c.path), ['sum.js']);
});

test('a review quotes only lines that exist', async (t) => {
  const { engine } = setup(t, { settings: tools('look') });
  const m = await go(engine, { template: 'inspect', objective: 'Review this project.', workspace: project(t), crew: ['claude'] });
  assert.deepEqual([m.state, m.outcome], ['completed', 'evidence_checked']);
  const text = deliverableOf(engine, m.id);
  assert.match(text, /sum\.js, line 1/);
  assert.doesNotMatch(text, /does not exist|outside\.txt/);
});

test('a tool that is off, missing or without a folder is refused before anything starts', async (t) => {
  const { engine } = setup(t);
  const dir = project(t);
  const ask = (more: Partial<CreateMission>) => engine.create({ ...CHANGE, workspace: dir, ...more } as CreateMission);
  await assert.rejects(ask({}), code('forbidden', /not turned on/));
  engine.saveSettings({ ...engine.settings, ...tools('fix') });
  await assert.rejects(ask({ workspace: null }), code('invalid_plan', /folder/));
  await assert.rejects(ask({ crew: [] }), code('invalid_plan', /at least one/));
  await assert.rejects(ask({ testCommand: 'npm test; id' }), code('invalid_input'));
  engine.saveSettings({ ...engine.settings, ...tools('fix', { path: '/nowhere/claude' }) });
  await assert.rejects(ask({}), code('invalid_input', /not installed/));
  assert.equal(engine.db.all('SELECT 1 FROM missions').length, 0);
});

test('turning a tool off stops its next run, and the plan fixes the model', async (t) => {
  const { engine } = setup(t, { settings: tools('fix') });
  const m = await engine.create({ ...CHANGE, workspace: project(t) } as CreateMission);
  assert.deepEqual(m.harnesses, { claude: { source: 'account', model: 'fix' } });
  engine.saveSettings({ ...engine.settings, ...tools('wrong', { enabled: false }) });
  engine.start(m.id, m.planHash!, m.requiredScopes);
  const end = await engine.finished(m.id, true);
  assert.equal(end.state, 'failed');
  assert.match(end.error!, /turned off/);
});

test('a used-up plan pauses the mission instead of burning attempts', async (t) => {
  const { engine } = setup(t, { settings: tools('limit') });
  const m = await go(engine, { template: 'inspect', objective: 'Review', workspace: project(t), crew: ['claude'] });
  assert.equal(m.state, 'paused');
  assert.match(m.error!, /no capacity/);
  assert.equal(m.usage.retries, 0);
});

test('runs of tools stay within the budget of the mission', async (t) => {
  const { engine } = setup(t, { settings: tools('look') });
  const m = await go(engine, { template: 'inspect', objective: 'Review', workspace: project(t), crew: ['claude'], budget: { maxHarnessRuns: 2 } });
  assert.equal(m.state, 'paused');
  assert.match(m.error!, /2 runs of external tools/);
  assert.throws(() => engine.resume(m.id), code('limit_exceeded'));
  engine.raiseBudget(m.id, { maxHarnessRuns: 5 });
  engine.resume(m.id);
  assert.equal((await engine.finished(m.id, true)).state, 'completed');
  assert.equal(engine.store.mission(m.id).usage.harnessRuns, 3);
});

const chat = (key: string): TaskSpec => { const { sim: _s, ...t } = simTask(key); return { ...t, executor: 'harness', harness: { id: 'claude', access: 'none' }, role: 'analyst' }; };
const planned = (model: string) => ({ harnesses: { claude: { source: 'account' as const, model } } });

test('never more external programs than allowed, and other work goes on', async (t) => {
  const { engine } = setup(t, { settings: { ...tools('say', { slots: 2 }), maxHarnessSlots: 2, maxWorkers: 12 } });
  const keys = Array.from({ length: 6 }, (_, i) => `h${i}`);
  const m = launch(engine, [...keys.map(chat), ...Array.from({ length: 40 }, (_, i) => simTask(`s${i}`)), fileTask(keys)], { maxHarnessRuns: 20 }, planned('say'));
  assert.equal((await engine.finished(m.id)).state, 'completed');
  assert.equal(engine.peak.harness, 2);
  assert.ok(engine.peak.workers > 4);
});

test('cancelling a mission ends its programs at once', async (t) => {
  const { engine } = setup(t, { settings: tools('hang') });
  const m = launch(engine, [chat('a'), fileTask(['a'])], {}, planned('hang'));
  await until(() => engine.db.get('SELECT pid FROM jobs WHERE pid IS NOT NULL'), 8000);
  const { pid, folder } = engine.db.get('SELECT pid, folder FROM jobs')!;
  engine.cancel(m.id);
  await until(() => !alive(pid) && !existsSync(folder), 8000);
  await until(() => engine.runtime().activeHarness === 0);
  assert.equal(engine.db.all('SELECT * FROM jobs').length, 0);
});

test('programs and folders that a crash left behind are cleaned up, and nothing else is touched', async (t) => {
  const path = join(tempDir(t), 'hive.db');
  const [mine, other] = [0, 1].map(() => spawn('/bin/sleep', ['60'], { detached: true, stdio: 'ignore' }));
  t.after(() => { for (const c of [mine!, other!]) c.kill('SIGKILL'); });
  const job = openJob();
  const foreign = decoy(t);
  const db = new Db(path);
  const add = 'INSERT INTO jobs (lease, mission_id, task_id, folder, pid, started, at) VALUES (?, ?, ?, ?, ?, ?, 1)';
  db.run(add, 'l1', 'm', 't', job.root, mine!.pid!, await startedAt(mine!.pid!));
  // The process id was given to another program meanwhile, and a damaged row names a folder that is not HIVE's.
  db.run(add, 'l2', 'm', 't', join(foreign, '..'), other!.pid!, 'Mon Jan  1 00:00:00 2001');
  db.close();
  const { engine } = setup(t, { path });
  await engine.swept;
  await until(() => mine!.signalCode !== null);
  assert.equal(other!.signalCode, null);
  assert.equal(existsSync(job.root), false);
  assert.equal(readFileSync(foreign, 'utf8'), 'private');
  assert.equal(engine.db.all('SELECT * FROM jobs').length, 0);
});

test('an external tool can take the place of the model for a role', async (t) => {
  const { engine, provider } = setup(t, { settings: tools('say') });
  const all = { analyst: 'claude', developer: 'claude', researcher: 'claude', synthesizer: 'claude' } as const;
  const m = await go(engine, { objective: 'Which is best?', strategy: 'direct', roleTools: all });
  assert.equal(m.state, 'completed', m.error ?? '');
  assert.ok(m.usage.harnessRuns > 0);
  assert.ok(m.requiredScopes.includes('harness.claude'));
  assert.equal(provider.id, 'fixture');
});

test('plans cannot smuggle in programs', () => {
  const bad = (t: object) => assert.throws(() => validatePlan([{ ...chat('a'), ...t } as TaskSpec]), code('invalid_plan'));
  bad({ harness: { id: 'bash', access: 'none' } });
  bad({ harness: { id: 'claude', access: 'write' } });
  bad({ executor: 'model' });
  bad({ command: ['id'] });
  bad({ role: 'courier' });
  bad({ role: 'synthesizer', harness: { id: 'claude', access: 'read' } });
  bad({ executor: 'command', harness: undefined, command: ['id'], role: 'analyst' });
});

test('a mission from a tool has limits on depth, number and repetition, and ends with its parent', async (t) => {
  const { engine } = setup(t);
  const parent = launch(engine, [simTask('a', [], { timeoutMs: 100_000 }, 60_000), fileTask(['a'])]);
  const from = { origin: 'mcp' as const, client: 'tester', parent: parent.id };
  const child = await engine.create({ objective: 'Compare two ways', strategy: 'direct' }, from);
  assert.deepEqual([child.origin, child.client, child.parentMission, child.depth], ['mcp', 'tester', parent.id, 1]);
  await assert.rejects(engine.create({ objective: 'x', strategy: 'direct' }, { ...from, parent: child.id }), code('limit_exceeded', /each other without end/));
  await assert.rejects(engine.create({ objective: ' test  OBJECTIVE ', strategy: 'direct' }, from), code('conflict', /circle/));
  await engine.create({ objective: 'two', strategy: 'direct' }, from);
  await engine.create({ objective: 'three', strategy: 'direct' }, from);
  await assert.rejects(engine.create({ objective: 'four', strategy: 'direct' }, from), code('limit_exceeded', /at most 3/));
  engine.cancel(parent.id);
  assert.equal(engine.store.mission(child.id).state, 'cancelled');
  await assert.rejects(engine.create({ objective: 'late', strategy: 'direct' }, from), code('invalid_state'));
});

test('missions share the budget of the mission that asked for them', async (t) => {
  const { engine } = setup(t);
  const parent = launch(engine, [simTask('a', [], { timeoutMs: 100_000 }, 60_000), fileTask(['a'])], { maxModelCalls: 1 });
  const child = await engine.create({ objective: 'Compare', strategy: 'pipeline' }, { origin: 'mcp', client: null, parent: parent.id });
  engine.start(child.id, child.planHash!, child.requiredScopes);
  const end = await engine.finished(child.id, true);
  assert.equal(end.state, 'paused');
  assert.match(end.error!, /shares them/);
});

test('a program can ask for a start, but only the owner gives it', async (t) => {
  const { engine } = setup(t);
  const from = { origin: 'mcp' as const, client: 'tester', parent: null };
  const m = await engine.create({ objective: 'Compare', strategy: 'direct' }, from);
  const asked = engine.requestStart(m.id, m.planHash!);
  assert.equal(asked.state, 'planned');
  assert.ok(asked.requestedAt);
  assert.throws(() => engine.requestStart(m.id, 'other'), code('conflict'));
  engine.saveSettings({ ...engine.settings, externalStart: 'safe' });
  assert.equal(engine.requestStart(m.id, m.planHash!).state, 'running');
  await engine.finished(m.id);
  const folder = await engine.create({ template: 'folder', objective: 'Survey', workspace: project(t) }, from);
  assert.equal(engine.requestStart(folder.id, folder.planHash!).state, 'planned', 'a folder always needs the owner');
});
