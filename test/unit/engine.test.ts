import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layers, validatePlan } from '../../src/server/graph.ts';
import { fileTask, launch, modelTask, setup, simTask } from './helpers.ts';

test('graph: finds layers and cycles, and rejects unsound plans', () => {
  assert.deepEqual(layers([simTask('a'), simTask('b'), simTask('c', ['a', 'b'])]), [['a', 'b'], ['c']]);
  assert.throws(() => layers([simTask('a', ['c']), simTask('b', ['a']), simTask('c', ['b'])]), /circle/);
  assert.throws(() => validatePlan([simTask('a', ['a'])]), /itself/);
  assert.throws(() => validatePlan([simTask('a', ['ghost'])]), /does not exist/);
  assert.throws(() => validatePlan([simTask('a'), simTask('a')]), /Two tasks/);
  assert.throws(() => validatePlan([]), /no tasks/);
  assert.throws(() => validatePlan([simTask('a'), simTask('b')], 1), /budget allows 1/);
  assert.throws(() => validatePlan([simTask('a', [], { role: 'courier' })]), /Couriers/);
  assert.throws(() => validatePlan([modelTask('a', [], { role: 'archivist' })]), /do not use a model/);
  assert.throws(() => validatePlan([{ ...simTask('a'), executor: 'tool', tool: { name: 'constructor', args: {} } }]), /does not exist/);
  assert.throws(() => validatePlan([{ ...simTask('a'), executor: 'tool', tool: { name: 'count_primes', args: { from: 0, to: '9; rm' } } }]), /number/);
  assert.throws(() => validatePlan([modelTask('a', [], { inputs: ['secret.txt'] })]), /was not supplied/);
});

test('a mission runs in dependency order and leaves a deliverable with provenance', async (t) => {
  const { engine, events } = setup(t);
  const m = await engine.finished(launch(engine, [simTask('a'), simTask('b'), simTask('c', ['a', 'b']), fileTask(['c'])]).id);
  assert.equal(m.state, 'completed');
  const started = events(m.id).filter((e) => e.type === 'task.started').map((e) => e.task_id);
  const { tasks, artifacts } = engine.detail(m.id);
  const id = (k: string) => tasks.find((x) => x.key === k)!.id;
  assert.ok(started.indexOf(id('c')) > started.indexOf(id('a')) && started.indexOf(id('c')) > started.indexOf(id('b')));
  const c = artifacts.find((a) => a.taskId === id('c'))!;
  assert.deepEqual(new Set(c.sources), new Set(artifacts.filter((a) => [id('a'), id('b')].includes(a.taskId!)).map((a) => a.id)));
  assert.match(engine.store.content(m.id, artifacts.find((a) => a.kind === 'deliverable')!.id).text, /result c/);
  assert.equal(new Set(tasks.map((x) => x.agentId)).size, 4, 'four agents took part');
});

test('a task never starts before its dependencies, on random graphs', async (t) => {
  const { engine, db } = setup(t, { settings: { maxWorkers: 16 } });
  const tasks = Array.from({ length: 150 }, (_, i) => simTask(`t${i}`, [...new Set([0, 1, 2].map(() => Math.floor(Math.random() * i)).filter((d) => d < i && Math.random() < 0.7))].map((d) => `t${d}`), {}, 1));
  const m = await engine.finished(launch(engine, [...tasks, fileTask(['t149'])], { maxParallel: 16 }).id);
  assert.equal(m.state, 'completed');
  const early = db.get('SELECT count(*) AS n FROM deps d JOIN tasks a ON a.id = d.task_id JOIN tasks b ON b.id = d.needs WHERE a.started_at < b.finished_at')!;
  assert.equal(early.n, 0);
});

test('concurrency stays within the limits for workers, model slots and missions', async (t) => {
  let now = 0; let most = 0;
  const { engine } = setup(t, { settings: { maxWorkers: 5, maxModelSlots: 2 } });
  const provider = engine.provider();
  const inner = provider.generate.bind(provider);
  provider.generate = async (...a) => { most = Math.max(most, ++now); try { return await inner(...a); } finally { now--; } };
  const model = launch(engine, [...Array.from({ length: 14 }, (_, i) => modelTask(`m${i}`)), fileTask(['m0'])], { maxModelCalls: 99, maxParallel: 16 });
  const sims = launch(engine, [...Array.from({ length: 40 }, (_, i) => simTask(`s${i}`, [], {}, 10)), fileTask(['s0'])], { maxParallel: 3 });
  let own = 0;
  const watch = setInterval(() => { own = Math.max(own, engine.detail(sims.id).tasks.filter((x) => x.state === 'running').length); }, 3);
  await Promise.all([engine.finished(model.id), engine.finished(sims.id)]);
  clearInterval(watch);
  assert.equal(most, 2, 'both model slots were used, and never more');
  assert.ok(engine.peak.workers <= 5 && engine.peak.workers >= 4);
  assert.ok(own <= 3 && own > 0);
});

test('a small mission is not starved by a large one, and priority decides within a mission', async (t) => {
  const { engine, events } = setup(t, { settings: { maxWorkers: 2 } });
  const large = launch(engine, [...Array.from({ length: 200 }, (_, i) => simTask(`l${i}`, [], {}, 5)), fileTask(['l0'])]);
  const small = launch(engine, [...Array.from({ length: 5 }, (_, i) => simTask(`s${i}`, [], {}, 5)), simTask('urgent', [], { priority: 9 }), fileTask(['s0'])]);
  await engine.finished(small.id);
  assert.ok(engine.detail(large.id).tasks.filter((x) => x.state === 'succeeded').length < 40);
  const urgent = engine.detail(small.id).tasks.find((x) => x.key === 'urgent')!.id;
  assert.equal(events(small.id).find((e) => e.type === 'task.started')!.task_id, urgent);
  engine.cancel(large.id);
});

test('crashes, bad output and stalls are retried, by another agent', async (t) => {
  const { engine, db, events } = setup(t);
  const sim = (failures: any) => ({ sim: { ms: 5, output: 'fine', failures } });
  const m = await engine.finished(launch(engine, [simTask('a', [], sim(['crash', 'bad_output'])), simTask('b', [], sim(['stall'])), fileTask(['a', 'b'])]).id);
  assert.equal(m.state, 'completed');
  assert.equal(m.usage.retries, 3);
  assert.ok(events(m.id).some((e) => e.type === 'task.stalled'));
  const agents = db.all('SELECT agent_id FROM attempts WHERE task_id = (SELECT id FROM tasks WHERE key = ? AND mission_id = ?)', 'a', m.id).map((r) => r.agent_id);
  assert.equal(new Set(agents).size, 3);
});

test('attempts and retries are bounded, dependents are blocked, and the mission fails with a reason', async (t) => {
  const { engine } = setup(t);
  const m = await engine.finished(launch(engine, [simTask('a', [], { sim: { ms: 1, output: '', failures: ['crash', 'crash', 'crash', 'crash'] } }), simTask('b', ['a']), simTask('ok'), fileTask(['b', 'ok'])], { maxReplans: 0 }).id);
  assert.equal(m.state, 'failed');
  assert.match(m.error!, /Task a.*failed/);
  const s = Object.fromEntries(engine.detail(m.id).tasks.map((x) => [x.key, [x.state, x.attempt]]));
  assert.deepEqual(s, { a: ['failed', 3], b: ['blocked', 0], ok: ['succeeded', 1], file: ['blocked', 0] });
  const none = await engine.finished(launch(engine, [simTask('a', [], { sim: { ms: 1, output: '', failures: ['crash'] } }), fileTask(['a'])], { maxReplans: 0, maxRetries: 0 }).id);
  assert.equal(none.state, 'failed');
});

test('a failed task is replaced once, and the plan stays sound', async (t) => {
  const { engine, events } = setup(t);
  const m = await engine.finished(launch(engine, [simTask('a', [], { sim: { ms: 1, output: 'second try', failures: ['crash', 'crash', 'crash'] } }), simTask('b', ['a']), fileTask(['b'])], { maxReplans: 1 }).id);
  assert.equal(m.state, 'completed');
  assert.equal(m.usage.replans, 1);
  const tasks = engine.detail(m.id).tasks;
  assert.equal(tasks.find((x) => x.key === 'a')!.replacedBy, tasks.find((x) => x.key === 'a~2')!.id);
  assert.deepEqual(tasks.find((x) => x.key === 'b')!.dependsOn, ['a~2']);
  assert.equal(events(m.id).filter((e) => e.type === 'mission.replanned').length, 1);
});

test('rejected work is redone once with the feedback, then reported as disputed', async (t) => {
  const run = async (verdicts: string[]) => {
    let n = 0;
    const { engine, provider } = setup(t, { reply: (r) => (r.schemaName === 'critique' ? JSON.stringify({ verdict: verdicts[n++], issues: ['The total is missing.'] }) : JSON.stringify({ text: 'A result that is long enough.' })) });
    const m = await engine.finished(launch(engine, [modelTask('do'), modelTask('check', ['do'], { role: 'verifier', output: 'critique', verifies: 'do' }), fileTask(['do', 'check'])]).id);
    return { m, provider, detail: engine.detail(m.id) };
  };
  const good = await run(['fail', 'pass']);
  assert.equal(good.m.state, 'completed');
  assert.deepEqual(good.detail.tasks.map((x) => x.key).sort(), ['check', 'check~2', 'do', 'do~2', 'file']);
  assert.match(good.provider.calls[2]!.prompt, /The total is missing/);
  assert.deepEqual(good.detail.tasks.find((x) => x.key === 'file')!.dependsOn, ['do~2', 'check~2']);
  const bad = await run(['fail', 'fail', 'fail', 'fail']);
  assert.equal(bad.detail.tasks.length, 5, 'no third version');
  assert.equal(bad.m.usage.replans, 1);
});

