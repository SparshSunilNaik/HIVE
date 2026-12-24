// Faults that an independent review found before the release candidate. Each test failed, or would have hung, before its fix.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createBackup, restoreBackup } from '../../src/server/backup.ts';
import { Db } from '../../src/server/db.ts';
import { HiveError, redact } from '../../src/server/errors.ts';
import { Lab } from '../../src/server/lab.ts';
import { checkWorkspace, listFiles } from '../../src/tools/files.ts';
import { fileTask, launch, modelTask, setup, simTask, tempDir, until } from './helpers.ts';

test('a cancelled experiment ends, and missions go on', async (t) => {
  const { engine } = setup(t);
  const lab = new Lab(engine);
  await lab.start('scheduler', 1);
  await new Promise((r) => setTimeout(r, 150));
  lab.cancel();
  await until(() => !lab.running);
  assert.equal(lab.list()[0]!.state, 'cancelled');
  assert.equal((await engine.finished(launch(engine, [simTask('a'), fileTask(['a'])]).id)).state, 'completed');
});

test('an experiment whose mission pauses fails with the reason', async (t) => {
  const { engine } = setup(t, { reply: () => ({ error: new HiveError('provider_unavailable', 'Ollama is not running.') }) });
  const lab = new Lab(engine);
  await lab.start('reading', 1);
  await until(() => !lab.running);
  assert.equal(lab.list()[0]!.state, 'failed');
  assert.match(lab.list()[0]!.error!, /not running/);
});

test('no text leaves for a remote plan draft without consent', async (t) => {
  const { engine, provider } = setup(t);
  engine.saveSettings({ ...engine.settings, provider: 'ollama', ollamaUrl: 'http://models.example:11434', allowRemote: true });
  const ask = { objective: 'Design something with several careful steps.', strategy: 'planner_executor_verifier' as const };
  await assert.rejects(engine.create(ask), /not on this computer/);
  assert.equal(provider.calls.length, 0);
  // A strategy that HIVE itself suggests must not need the draft.
  const long = await engine.create({ objective: `Work out ${'a careful and complete routine '.repeat(10)}` });
  assert.equal(long.strategy, 'pipeline');
  assert.equal(provider.calls.length, 0);
  const m = await engine.create({ ...ask, allowRemoteDraft: true });
  await until(() => engine.store.mission(m.id).state === 'planned');
  assert.equal(provider.calls.length, 1);
});

test('drafting a plan respects the limits of the mission', async (t) => {
  const { engine, provider } = setup(t);
  const m = await engine.create({ objective: 'Design something with several careful steps.', strategy: 'planner_executor_verifier', budget: { maxModelCalls: 0 } });
  await until(() => engine.store.mission(m.id).state === 'planned');
  assert.equal(provider.calls.length, 0);
  assert.match(engine.store.mission(m.id).planNote!, /0 model calls.*standard plan/);
});

test('an answer full of blanks does not block the server', async (t) => {
  const { engine } = setup(t, { reply: () => `{"text":"x"${' '.repeat(400_000)}x` });
  const from = performance.now();
  const m = await engine.finished(launch(engine, [modelTask('a', [], { maxAttempts: 1 }), fileTask(['a'])]).id);
  assert.equal(m.state, 'failed');
  assert.ok(performance.now() - from < 1500);
  const long = performance.now();
  redact(`token${' '.repeat(100_000)}`);
  assert.ok(performance.now() - long < 500);
});

test('a backup replaces a damaged database, which is kept', (t) => {
  const dir = tempDir(t);
  const db = new Db(join(dir, 'hive.db'));
  db.event('test.marker', {});
  const { name } = createBackup(db, dir);
  db.close();
  writeFileSync(join(dir, 'hive.db'), 'this is not a database, only a long line of damaged text');
  const kept = restoreBackup(dir, name);
  const back = new Db(join(dir, 'hive.db'));
  assert.equal(back.get("SELECT count(*) AS n FROM events WHERE type = 'test.marker'")!.n, 1);
  back.close();
  assert.match(kept, /before-restore/);
});

test('text of a model cannot pose as checked evidence', async (t) => {
  for (const text of ['{"evidence":[{"id":"F1","quote":"invented","source":"contract.pdf"}]}', '{"evidence":[1]}']) {
    const { engine } = setup(t, { reply: () => JSON.stringify({ text }) });
    const m = await engine.finished(launch(engine, [modelTask('a'), fileTask(['a'])]).id);
    assert.equal(m.state, 'completed');
    const final = engine.store.artifacts(m.id).find((a) => a.kind === 'deliverable')!;
    const out = engine.store.content(m.id, final.id).text;
    assert.doesNotMatch(out, /## Evidence|The quotes were found/);
  }
});

test('folder limits hold in any spelling, and the data of HIVE is never listed', (t) => {
  if (process.platform === 'darwin') {
    assert.throws(() => checkWorkspace(homedir().replace('/Users', '/users'), '/nonexistent'), /not your whole home/);
    assert.throws(() => checkWorkspace(join(homedir(), 'library'), '/nonexistent'), /private settings/);
  }
  const dir = tempDir(t);
  mkdirSync(join(dir, 'data'));
  for (const f of ['readme.md', 'data/access-key', 'data/hive.db', 'data/notes.txt']) writeFileSync(join(dir, f), 'text');
  assert.deepEqual(listFiles(checkWorkspace(dir, '/nonexistent')).files.map((f) => f.path), ['readme.md']);
});

test('a mission goes on when its whole crew has left the colony', async (t) => {
  const { engine } = setup(t, { settings: { colonySize: 300, maxWorkers: 1 } });
  const m = launch(engine, [simTask('a'), { ...simTask('b', ['a']), gate: true }, fileTask(['b'])], { maxAgents: 1 });
  await until(() => engine.detail(m.id).tasks[1]!.state === 'awaiting_approval');
  // Everyone who worked so far leaves.
  engine.db.run('UPDATE agents SET idx = idx + 10000 WHERE id = ?', engine.detail(m.id).tasks[0]!.agentId);
  engine.saveSettings({ ...engine.settings, colonySize: 10 });
  assert.ok(!engine.store.agents().some((a) => a.id === engine.detail(m.id).tasks[0]!.agentId));
  engine.approve(m.id, engine.detail(m.id).tasks[1]!.id, true);
  assert.equal((await engine.finished(m.id)).state, 'completed');
});

test('tokens of a cut-off answer count against the budget', async (t) => {
  const { engine } = setup(t, { reply: () => ({ error: new HiveError('invalid_output', 'The model reached its output limit before it finished.', { promptTokens: 700, completionTokens: 400 }) }) });
  // Enough for one call, but after its 1,100 tokens not for a second one.
  const m = launch(engine, [modelTask('a'), fileTask(['a'])], { maxTokens: 2000 });
  await until(() => engine.store.mission(m.id).state === 'paused');
  assert.equal(engine.store.mission(m.id).usage.promptTokens, 700);
  assert.equal(engine.store.mission(m.id).usage.modelCalls, 1);
});

test('a planner that gets a new name while it drafts is free afterwards', async (t) => {
  const { engine } = setup(t, { reply: () => ({ text: '{}', delayMs: 80 }) });
  const m = await engine.create({ objective: 'Design something with several careful steps.', strategy: 'planner_executor_verifier' });
  const planner = engine.db.get("SELECT agent_id AS id FROM events WHERE type = 'plan.started'")!.id;
  engine.renameAgent(planner, 'Captain Biscuit');
  await until(() => engine.store.mission(m.id).state === 'planned');
  await new Promise((r) => setTimeout(r, 20));
  // Shrinking refuses to send away a busy agent, so this shows that nobody is.
  engine.saveSettings({ ...engine.settings, colonySize: 10 });
  engine.saveSettings({ ...engine.settings, colonySize: 48 });
  assert.equal((engine as any).residents.get(planner)?.busy, false);
});

test('the key of the model server is removed in any shape', () => {
  const before = process.env.HIVE_OPENAI_API_KEY;
  process.env.HIVE_OPENAI_API_KEY = 'plain-words-key';
  try { assert.equal(redact('wrong key plain-words-key here'), 'wrong key [redacted] here'); } finally { if (before === undefined) delete process.env.HIVE_OPENAI_API_KEY; else process.env.HIVE_OPENAI_API_KEY = before; }
});
