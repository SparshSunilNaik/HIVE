import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { HiveError } from '../../src/server/errors.ts';
import { Db } from '../../src/server/db.ts';
import { fileTask, launch, modelTask, setup, simTask, tempDir, until } from './helpers.ts';

const code = (c: string) => (e: unknown) => e instanceof HiveError && e.code === c;

test('pause lets running work finish and starts nothing new; resume continues', async (t) => {
  const { engine } = setup(t, { settings: { maxWorkers: 1 } });
  const m = launch(engine, [simTask('a', [], {}, 80), simTask('b', ['a']), fileTask(['b'])]);
  engine.pause(m.id);
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(engine.detail(m.id).tasks.map((x) => x.state), ['succeeded', 'ready', 'pending']);
  assert.throws(() => engine.pause(m.id), code('invalid_state'));
  engine.resume(m.id);
  assert.equal((await engine.finished(m.id)).state, 'completed');
});

test('cancel stops running work, and a late result is discarded', async (t) => {
  let release!: () => void;
  const { engine, db, provider } = setup(t);
  provider.generate = () => new Promise((resolve) => { release = () => resolve({ text: '{"text":"far too late to matter, but long enough"}', model: 'x', promptTokens: 1, completionTokens: 1, measured: false }); });
  const m = launch(engine, [modelTask('a'), fileTask(['a'])]);
  await until(() => release);
  engine.cancel(m.id);
  release();
  await until(() => engine.runtime().activeWorkers === 0);
  assert.equal(engine.store.mission(m.id).state, 'cancelled');
  assert.ok(engine.detail(m.id).tasks.every((x) => x.state === 'cancelled'));
  assert.equal(engine.store.artifacts(m.id).length, 0);
  assert.equal(db.get("SELECT count(*) AS n FROM events WHERE type = 'task.discarded'")!.n, 1);
});

test('budgets pause the mission before the limit is passed, and can be raised', async (t) => {
  const { engine } = setup(t);
  const m = launch(engine, [modelTask('a'), modelTask('b', ['a']), modelTask('c', ['b']), fileTask(['c'])], { maxModelCalls: 2 });
  await until(() => engine.store.mission(m.id).state === 'paused');
  assert.equal(engine.store.mission(m.id).usage.modelCalls, 2);
  assert.match(engine.store.mission(m.id).error!, /2 model calls/);
  assert.throws(() => engine.resume(m.id), code('limit_exceeded'));
  engine.raiseBudget(m.id, { maxModelCalls: 5 });
  engine.resume(m.id);
  assert.equal((await engine.finished(m.id)).usage.modelCalls, 3);
});

test('the queue refuses more work than its limit', (t) => {
  const { engine } = setup(t, { settings: { maxQueued: 20 } });
  launch(engine, Array.from({ length: 18 }, (_, i) => simTask(`a${i}`, [], {}, 500)));
  assert.throws(() => launch(engine, Array.from({ length: 18 }, (_, i) => simTask(`b${i}`))), code('limit_exceeded'));
});

test('start needs the reviewed plan and every permission it uses', async (t) => {
  const { engine } = setup(t);
  const m = await engine.create({ objective: 'Compare two ways to store bicycles in a small hallway.', strategy: 'competing' });
  assert.equal(m.state, 'planned');
  assert.deepEqual(m.requiredScopes, ['model.local']);
  assert.throws(() => engine.start(m.id, 'something-else', m.requiredScopes), code('conflict'));
  assert.throws(() => engine.start(m.id, m.planHash!, []), code('forbidden'));
  engine.start(m.id, m.planHash!, ['model.local', 'workspace.read']);
  assert.deepEqual(engine.store.mission(m.id).grantedScopes, ['model.local'], 'unneeded grants are not kept');
  assert.equal((await engine.finished(m.id)).state, 'completed');
});

test('an approval gate holds the step until the owner decides', async (t) => {
  const { engine } = setup(t);
  const tasks = [simTask('a'), simTask('b', ['a'], { gate: true }), fileTask(['b'])];
  const m = launch(engine, tasks);
  await until(() => engine.detail(m.id).tasks[1]!.state === 'awaiting_approval');
  await new Promise((r) => setTimeout(r, 60));
  const other = launch(engine, [simTask('x'), fileTask(['x'])]);
  const gated = engine.detail(m.id).tasks[1]!;
  assert.equal(gated.state, 'awaiting_approval');
  assert.throws(() => engine.approve(other.id, gated.id, true), code('not_found'));
  engine.approve(m.id, gated.id, true);
  assert.equal((await engine.finished(m.id)).state, 'completed');
  const declined = launch(engine, tasks);
  await until(() => engine.detail(declined.id).tasks[1]!.state === 'awaiting_approval');
  engine.approve(declined.id, engine.detail(declined.id).tasks[1]!.id, false);
  assert.equal((await engine.finished(declined.id)).state, 'failed');
});

test('the emergency stop interrupts everything without using up attempts', async (t) => {
  const { engine } = setup(t);
  const m = launch(engine, [simTask('a', [], {}, 400), fileTask(['a'])]);
  engine.emergencyStop();
  await until(() => engine.runtime().activeWorkers === 0);
  assert.equal(engine.store.mission(m.id).state, 'paused');
  assert.throws(() => engine.resume(m.id), code('invalid_state'));
  assert.throws(() => launch(engine, [simTask('z')]), code('invalid_state'));
  engine.clearEmergency();
  engine.resume(m.id);
  const done = await engine.finished(m.id);
  assert.equal(done.state, 'completed');
  assert.equal(done.usage.retries, 0);
});

test('a graceful restart continues where it stopped', async (t) => {
  const path = join(tempDir(t), 'hive.db');
  const first = setup(t, { path, settings: { maxWorkers: 1 } });
  const m = launch(first.engine, [simTask('a'), simTask('b', ['a'], {}, 5000), simTask('c', ['b']), fileTask(['c'])]);
  await until(() => first.engine.detail(m.id).tasks[1]!.state === 'running');
  const before = first.engine.detail(m.id).tasks[0]!;
  await first.close();
  const raw = new Db(path);
  raw.run("UPDATE tasks SET spec = json_set(spec, '$.sim.ms', 5) WHERE key = 'b'");
  raw.close();
  const second = setup(t, { path });
  const done = await second.engine.finished(m.id);
  assert.equal(done.state, 'completed');
  const after = second.engine.detail(m.id).tasks[0]!;
  assert.equal(after.artifactId, before.artifactId);
  assert.equal(after.attempt, 1, 'finished work is not repeated');
});

test('a killed process loses no finished work, and each result is stored once', async (t) => {
  const path = join(tempDir(t), 'hive.db');
  const child = spawn(process.execPath, [new URL('./crash-child.ts', import.meta.url).pathname, path], { stdio: ['ignore', 'pipe', 'inherit'] });
  const id = await new Promise<string>((resolve) => child.stdout.on('data', (d) => resolve(String(d).trim())));
  const peek = new Db(path);
  await until(() => (peek.get("SELECT count(*) AS n FROM tasks WHERE state = 'succeeded'")!.n as number) >= 8);
  child.kill('SIGKILL');
  await new Promise((r) => child.once('exit', r));
  const done = new Set(peek.all("SELECT id FROM tasks WHERE state = 'succeeded'").map((r) => r.id));
  assert.ok(peek.get("SELECT count(*) AS n FROM tasks WHERE state = 'running'")!.n as number > 0, 'the kill hit running work');
  peek.close();
  const { engine, db } = setup(t, { path });
  const m = await engine.finished(id);
  assert.equal(m.state, 'completed');
  assert.equal(db.integrity(), 'ok');
  assert.ok(db.all('SELECT task_id FROM attempts WHERE attempt > 1').every((r) => !done.has(r.task_id)));
  assert.equal(db.get("SELECT max(n) AS n FROM (SELECT count(*) AS n FROM artifacts WHERE kind = 'result' GROUP BY task_id)")!.n, 1);
  assert.ok((db.get("SELECT count(*) AS n FROM attempts WHERE state = 'lost'")!.n as number) > 0);
});

