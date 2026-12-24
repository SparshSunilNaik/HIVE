// Faults found by the audit of 0.9.0-rc.1. Each test failed on that version.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import type { CreateMission, Mission, Task } from '../../src/shared/contracts.ts';
import type { Engine } from '../../src/server/engine.ts';
import { calculate } from '../../src/tools/calc.ts';
import { TOOLS } from '../../src/tools/registry.ts';
import { Governor } from '../../src/server/governor.ts';
import { plannedWork, type PlanRequest } from '../../src/server/plans.ts';
import { DEFAULT_SETTINGS } from '../../src/shared/contracts.ts';
import { serve } from '../../src/server/http.ts';
import { apply, forget, worldFrom } from '../../web/state.ts';
import { fileTask, launch, modelTask, setup, simTask, tempDir, until } from './helpers.ts';

const J = JSON.stringify;
const LONG = J({ text: 'A result that is long enough to satisfy the eighty character minimum that the write task has, surely.' });
const verdict = (v: string): string => J({ verdict: v, issues: v === 'pass' ? [] : ['A problem.'] });

/** An engine whose scripted model counts as a real one, so that outcomes are judged as in a live mission. */
function live(t: TestContext, options: Parameters<typeof setup>[1]) {
  const s = setup(t, options);
  Object.defineProperty(s.provider, 'id', { value: 'ollama' });
  return s;
}
async function begin(engine: Engine, request: CreateMission): Promise<string> {
  const m = await engine.create(request);
  engine.start(m.id, m.planHash!, m.requiredScopes);
  return m.id;
}
const document = (engine: Engine, id: string): string => engine.store.content(id, engine.detail(id).artifacts.findLast((a) => a.kind === 'deliverable')!.id).text;

test('a replaced check that rejects the work does not leave the mission stuck', async (t) => {
  let n = 0;
  const { engine } = live(t, { reply: (r) => (r.schemaName === 'critique' ? (++n <= 3 ? 'not json' : n === 4 ? verdict('fail') : verdict('pass')) : LONG) });
  const id = await begin(engine, { objective: 'Name a good book', strategy: 'direct', acceptance: ['is clear'] });
  const m = await engine.finished(id);
  assert.equal(m.state, 'completed');
  assert.equal(m.outcome, 'reviewed');
  assert.equal(m.usage.replans, 2);
});

test('a fault while storing a result fails the task instead of leaving it running', async (t) => {
  const { engine } = live(t, { reply: () => LONG });
  const put = engine.store.putArtifact.bind(engine.store);
  engine.store.putArtifact = (a, expected) => { if (a.kind === 'result') throw new Error('disk trouble'); return put(a, expected); };
  const m = await engine.finished(await begin(engine, { objective: 'Name a good book', strategy: 'direct' }));
  assert.equal(m.state, 'failed');
  assert.equal(engine.runtime().activeWorkers, 0);
});

test('meeting a word limit is not evidence from sources', async (t) => {
  const { engine } = live(t, { reply: () => LONG });
  const m = await engine.finished(await begin(engine, { objective: 'Name a good book', strategy: 'direct', acceptance: ['at most 100 words'] }));
  assert.equal(m.outcome, 'unverified');
});

test('an undecided final check makes the result disputed, and an early comment on a draft does not', async (t) => {
  for (const [draft, final, expected] of [['pass', 'uncertain', 'disputed'], ['uncertain', 'uncertain', 'disputed'], ['fail', 'pass', 'reviewed'], ['pass', 'fail', 'disputed']] as const) {
    const { engine } = live(t, { reply: (r) => (r.schemaName === 'critique' ? verdict(/Challenge the draft/.test(r.prompt) ? draft : final) : LONG) });
    const id = await begin(engine, { objective: 'Name a good book', strategy: 'pipeline', budget: { maxReplans: 0 } });
    assert.equal((await engine.finished(id)).outcome, expected, `${draft}, then ${final}`);
    if (draft === 'fail') assert.match(document(engine, id), /comments on drafts/i);
  }
});

test('every part of a long document is read, or the plan is refused', async (t) => {
  let text = '';
  for (let i = 0; text.length < 400_000; i++) text += `Fact number ${i} says that the harbour lamp ${i} was replaced in the spring.\n`;
  let seen = 0;
  const { engine } = live(t, { reply: (r) => {
    if (r.schemaName === 'critique') return verdict('pass');
    if (r.schemaName !== 'findings') return J({ text: 'The lamps were replaced in the spring, as the evidence shows [F1]. '.repeat(3) });
    const part = /<data-\w+ name="[^"]*">\n([\s\S]*?)\n<\/data-/.exec(r.prompt)![1]!;
    seen += part.length;
    return J({ findings: [{ claim: 'c', quote: part.split('\n')[1] }] });
  } });
  const request: CreateMission = { objective: 'What was replaced?', strategy: 'map_reduce', inputs: [{ name: 'a.txt', mediaType: 'text/plain', text }] };
  await assert.rejects(engine.create(request), /at least 50 model calls, but the budget allows/);
  const id = await begin(engine, { ...request, budget: { maxTasks: 100, maxModelCalls: 100, maxTokens: 1_000_000 } });
  const m = await engine.finished(id);
  assert.equal(m.outcome, 'evidence_checked');
  assert.ok(seen >= text.length - 100, `${seen} of ${text.length} characters were read`);
});

test('a text that was cut to fit is named in the deliverable', async (t) => {
  const { engine } = live(t, { reply: () => LONG });
  const id = await begin(engine, { objective: 'Name a good book', strategy: 'direct', inputs: [{ name: 'long.txt', mediaType: 'text/plain', text: 'word '.repeat(6000) }] });
  await engine.finished(id);
  assert.match(document(engine, id), /What is not certain[\s\S]*saw only the beginning of: long\.txt/);
});

test('a drafted plan without a researcher still gives someone the documents', () => {
  const request: PlanRequest = { objective: 'o', constraints: [], acceptance: [], inputs: [{ name: 'a.txt', mediaType: 'text/plain', text: 'x' }], workspace: null, strategy: 'planner_executor_verifier', mode: 'live', template: null, seed: 1, gateFinal: false };
  const tasks = plannedWork(request, { tasks: [{ id: 'a', title: 'Examine', role: 'analyst', instructions: 'Examine the document', depends_on: [] }, { id: 'b', title: 'Solve', role: 'developer', instructions: 'Solve the problem', depends_on: ['a'] }] });
  assert.deepEqual(tasks.filter((x) => x.inputs?.length).map((x) => x.key), ['do-a']);
});

test('a short word limit can be met', async (t) => {
  const { engine } = live(t, { reply: (r) => (r.schemaName === 'critique' ? verdict('pass') : /Your task: Write the final version/.test(r.prompt) ? J({ text: 'Little minds with big ideas build together.' }) : LONG) });
  const m = await engine.finished(await begin(engine, { objective: 'Give me a slogan', strategy: 'pipeline', acceptance: ['at most 10 words'] }));
  assert.equal(m.state, 'completed', m.error ?? '');
});

test('waiting for approval or for capacity does not use up working time', async (t) => {
  const { engine } = setup(t);
  engine.holdFor('A measurement is running.');
  const m = launch(engine, [simTask('a'), simTask('b', ['a'], { gate: true }), fileTask(['b'])], { maxDurationMs: 1000 });
  await new Promise((r) => setTimeout(r, 600));
  engine.holdFor(null);
  await until(() => engine.detail(m.id).tasks[1]!.state === 'awaiting_approval');
  await new Promise((r) => setTimeout(r, 600));
  engine.approve(m.id, engine.detail(m.id).tasks[1]!.id, true);
  const done = await engine.finished(m.id, true);
  assert.equal(done.state, 'completed', done.error ?? '');
  assert.ok(done.usage.activeMs < 500, `${done.usage.activeMs} ms`);
});

test('the time limit also stops work that is running, and the mission can go on afterwards', async (t) => {
  const { engine } = setup(t);
  const m = launch(engine, [simTask('a', [], {}, 1800), fileTask(['a'])], { maxDurationMs: 1000 });
  const paused = await engine.finished(m.id, true);
  assert.equal(paused.state, 'paused');
  assert.match(paused.error!, /limit of 1 seconds/);
  await until(() => engine.runtime().activeWorkers === 0);
  assert.throws(() => engine.resume(m.id), /Raise the budget/);
  engine.raiseBudget(m.id, { maxDurationMs: 60_000 });
  engine.resume(m.id);
  assert.equal((await engine.finished(m.id)).state, 'completed');
});

test('parallel model calls stay within the tokens of the mission', async (t) => {
  const { engine } = setup(t, { settings: { maxModelSlots: 4, outputTokens: 200 }, reply: () => ({ text: LONG, delayMs: 20 }) });
  const keys = ['a', 'b', 'c', 'd', 'e', 'f'];
  const m = launch(engine, [...keys.map((k) => modelTask(k)), fileTask(keys)], { maxTokens: 1200 });
  const end = await engine.finished(m.id, true);
  await until(() => engine.runtime().activeWorkers === 0);
  const u = engine.store.mission(m.id).usage;
  assert.equal(end.state, 'paused');
  assert.match(end.error!, /next model call may need/);
  assert.ok(u.modelCalls >= 2 && u.promptTokens + u.completionTokens <= 1200, `${u.modelCalls} calls, ${u.promptTokens + u.completionTokens} tokens`);
});

test('lasting processor load holds work back between the tasks of a mission', async (t) => {
  const { engine } = setup(t, { settings: { maxWorkers: 1, pauseOnPressure: true, maxLoadPercent: 50 } });
  engine.governor.sample = () => {};
  engine.governor.memoryPressure = 'normal';
  const m = launch(engine, [simTask('a', [], {}, 100), simTask('b', ['a']), fileTask(['b'])]);
  engine.governor.loaded(100, 50, Date.now() - 9000);
  await new Promise((r) => setTimeout(r, 300));
  assert.match(engine.runtime().hold ?? '', /processor/);
  assert.deepEqual(engine.detail(m.id).tasks.map((x) => x.state), ['succeeded', 'ready', 'pending']);
  engine.governor.loaded(10, 50);
  assert.equal((await engine.finished(m.id)).state, 'completed');
});

test('a gap between two measurements does not count as load', () => {
  const g = new Governor();
  g.loaded(100, 50, 1000);
  assert.match(g.hold({ ...DEFAULT_SETTINGS, maxLoadPercent: 50 }, 10_000)!, /processor/);
  g.sample(50, Date.now() + 60_000);
  assert.equal(g.hold({ ...DEFAULT_SETTINGS, maxLoadPercent: 50 }, Date.now() + 60_000), null);
});

test('arithmetic is exact, and a rounded result says so', () => {
  const cases: [string, string, boolean][] = [
    ['0.1 + 0.2', '0.3', true], ['2^64 + 1', '18446744073709551617', true], ['9007199254740993 + 0', '9007199254740993', true], ['99999999999 * 99999999999', '9999999999800000000001', true],
    ['1 / 3', '0.333333333333333', false], ['-2 / 3', '-0.666666666666667', false], ['1/3 + 1/3 + 1/3', '1', true], ['7.5 % 2', '1.5', true], ['-7 % 3', '-1', true], ['7 % -3', '1', true], ['2^-2', '0.25', true], ['-2^2', '-4', true], ['(1/8)^3', '0.001953125', true], ['0/5', '0', true], ['1^999999999', '1', true],
  ];
  for (const [question, text, exact] of cases) assert.deepEqual(calculate(question), { text, exact }, question);
  const from = performance.now();
  for (const refused of ['9^9^9', '2^0.5', '1/0', '0^-1', '5 % 0', '1..2', '0.5^999999999']) assert.throws(() => calculate(refused), /too large|whole exponents|divides by zero|cannot|can read/, refused);
  assert.ok(performance.now() - from < 200);
});

test('a balanced ledger passes the second calculation', () => {
  const rows: string[] = [];
  let k = 7;
  const next = () => (k = (k * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < 2000; i++) { const v = (next() * 1e6).toFixed(2); rows.push(v, `-${v}`); }
  rows.sort(() => next() - 0.5);
  const context = (results: unknown[]) => ({ inputs: { 't.csv': `amount\n${rows.join('\n')}` }, results: results.map((data) => ({ key: '', title: '', content: J(data) })), workspace: null });
  const parts = Array.from({ length: 10 }, (_, i) => TOOLS.csv_profile!.run({ input: 't.csv', from: i * 400, to: (i + 1) * 400 }, context([])).data);
  const merged = TOOLS.csv_merge!.run({}, context(parts)).data as { columns: { sum: number }[] };
  assert.equal(TOOLS.csv_recompute!.run({ input: 't.csv' }, context([merged])).verdict, 'pass');
  merged.columns[0]!.sum += 5;
  assert.equal(TOOLS.csv_recompute!.run({ input: 't.csv' }, context([merged])).verdict, 'fail');
});

test('a stand-in works with the instructions of the task, not with their own', async (t) => {
  const { engine, provider } = setup(t, { reply: () => LONG });
  const developers = engine.store.agents().filter((a) => a.role === 'developer').length;
  engine.addRole({ name: 'Pirate', base: 'developer', instructions: 'Talk like a pirate.', model: 'other-model' }, developers - 1);
  // Two agents at most, so a developer also has to take the verifier's task.
  const m = launch(engine, [...['a', 'b', 'c'].map((k) => modelTask(k, [], { role: 'developer' })), modelTask('v', ['a', 'b', 'c'], { role: 'verifier' }), fileTask(['v'])], { maxAgents: 2 });
  await engine.finished(m.id);
  assert.ok(provider.calls.some((c) => c.system.includes('pirate') && c.model === 'other-model'));
  for (const c of provider.calls.filter((x) => x.system.startsWith('You are the verifier'))) assert.ok(!c.system.includes('pirate') && c.model !== 'other-model');
});

test('a corrected task hears the newest complaint as well', async (t) => {
  let checks = 0;
  const { engine, provider } = setup(t, { reply: (r, n) => (r.schemaName === 'critique' ? J({ verdict: checks++ ? 'pass' : 'fail', issues: ['The first complaint'] }) : J({ text: n === 3 ? 'short' : 'A result that is long enough.' })) });
  const m = launch(engine, [modelTask('do', [], { checks: [{ kind: 'min_chars', value: 20 }] }), modelTask('check', ['do'], { role: 'verifier', output: 'critique', verifies: 'do' }), fileTask(['do', 'check'])]);
  assert.equal((await engine.finished(m.id)).state, 'completed');
  assert.ok(provider.calls.some((c) => /The first complaint[\s\S]*Later: 5 characters, at least 20 needed/.test(c.prompt)));
});

test('specialists stay when the colony shrinks', (t) => {
  const { engine } = setup(t);
  engine.addRole({ name: 'Editor', base: 'researcher', instructions: 'Prefer short words.', model: null }, 3);
  engine.saveSettings({ ...engine.settings, colonySize: 30 });
  assert.equal(engine.store.agents().length, 30);
  assert.equal(engine.store.agents().filter((a) => a.customRole).length, 3);
});

test('a plan whose drafting was interrupted by a stop is drafted again', async (t) => {
  const path = `${tempDir(t)}/hive.db`;
  const plan = J({ tasks: [{ id: 'a', title: 'Examine it', role: 'analyst', instructions: 'Examine the objective.', depends_on: [] }] });
  const ask: CreateMission = { objective: 'Design something with several careful steps.', strategy: 'planner_executor_verifier' };
  const first = setup(t, { path, reply: () => ({ text: plan, delayMs: 5000 }) });
  const m = await first.engine.create(ask);
  await until(() => first.provider.calls.length === 1);
  await first.close();
  const second = setup(t, { path, reply: (_r, n) => ({ text: plan, delayMs: n === 1 ? 5000 : 0 }) });
  await until(() => second.provider.calls.length === 1);
  second.engine.emergencyStop();
  await until(() => second.engine.runtime().activeModel === 0);
  assert.equal(second.engine.store.mission(m.id).state, 'planning');
  second.engine.clearEmergency();
  await until(() => second.engine.store.mission(m.id).state === 'planned');
  assert.match(second.engine.store.mission(m.id).planNote!, /Drafted by/);
});

test('deleting a mission while its plan is drafted leaves nothing behind', async (t) => {
  const { engine, db, provider } = setup(t, { reply: () => ({ text: '{}', delayMs: 5000 }) });
  const m = await engine.create({ objective: 'Design something with several careful steps.', strategy: 'planner_executor_verifier' });
  await until(() => provider.calls.length === 1);
  engine.cancel(m.id);
  engine.remove(m.id);
  await until(() => engine.runtime().activeModel === 0);
  assert.equal(db.get('SELECT count(*) AS n FROM events WHERE mission_id = ?', m.id)!.n, 0);
});

test('the event stream catches up completely after a long absence', async (t) => {
  const { engine, db } = setup(t);
  const server = await serve(engine, { port: 0, key: 'k', webDir: '/nonexistent', dataDir: '/nonexistent', instance: 'i' });
  t.after(() => server.close());
  const first = db.lastSeq() + 1;
  db.tx(() => { for (let i = 0; i < 12_000; i++) db.event('test.tick', {}, { i }); });
  const last = db.lastSeq();
  const response = await fetch(`http://127.0.0.1:${server.port}/api/stream?after=${first - 1}`, { headers: { authorization: 'Bearer k' } });
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  const seen: number[] = [];
  let buffer = '';
  while (seen.at(-1) !== last) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const l of lines) for (const e of JSON.parse(l).events ?? []) seen.push(e.seq);
  }
  await reader.cancel();
  assert.deepEqual(seen, Array.from({ length: last - first + 1 }, (_, i) => first + i));
});

test('"stop" also ends a HIVE that is too busy to answer', async (t) => {
  const env = { ...process.env, HIVE_DATA: tempDir(t), HIVE_PORT: '0' };
  const cli = (...args: string[]) => spawn(process.execPath, ['src/cli.ts', ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const server = cli('run', '--no-build');
  t.after(() => { server.kill('SIGCONT'); server.kill('SIGKILL'); });
  await once(server.stdout, 'data');
  await new Promise((r) => setTimeout(r, 100));
  server.kill('SIGSTOP');
  setTimeout(() => server.kill('SIGCONT'), 2500);
  const stop = cli('stop');
  let said = '';
  stop.stdout.on('data', (d) => { said += d; });
  await Promise.all([once(stop, 'exit'), once(server, 'exit')]);
  assert.match(said, /has stopped/);
});

test('the page counts failures and forgets the tasks of old missions', () => {
  const w = worldFrom({ agents: [{ id: 'a1', name: 'A', role: 'analyst', customRole: null, seed: 1, completed: 0, failed: 0 }], missions: [{ id: 'm1', state: 'completed', finishedAt: 1 }, { id: 'm2', state: 'completed', finishedAt: 2 }, { id: 'm3', state: 'running', finishedAt: null }] as Mission[], tasks: ['m1', 'm2', 'm3'].map((m) => ({ id: `t-${m}`, missionId: m, state: 'running', agentId: null }) as unknown as Task) });
  apply(w, { seq: 1, at: 1, type: 'task.retry', missionId: 'm3', taskId: 't-m3', agentId: 'a1', data: { reason: 'x' } });
  assert.equal(w.agents.get('a1')!.failed, 1);
  forget(w);
  assert.deepEqual([...w.tasks.keys()], ['t-m2', 't-m3']);
});
