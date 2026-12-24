import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HiveError } from '../../src/server/errors.ts';
import { fileTask, launch, setup, simTask } from './helpers.ts';

const code = (c: string) => (e: unknown) => e instanceof HiveError && e.code === c;

test('artifacts keep versions, refuse stale writes, and stay inside their mission', async (t) => {
  const { engine, db } = setup(t);
  const a = launch(engine, [simTask('a'), fileTask(['a'])]);
  const b = launch(engine, [simTask('a'), fileTask(['a'])]);
  await Promise.all([engine.finished(a.id), engine.finished(b.id)]);
  const put = (text: string, expected?: number) => engine.store.putArtifact({ missionId: a.id, taskId: null, agentId: null, name: 'note', kind: 'result', mediaType: 'text/plain', text, sources: [] }, expected);
  assert.equal(put('one', 0).version, 1);
  assert.equal(put('two', 1).version, 2);
  assert.throws(() => put('stale', 1), code('conflict'));
  const mine = engine.store.artifacts(a.id)[0]!;
  assert.throws(() => engine.store.content(b.id, mine.id), code('not_found'));
  db.run("UPDATE blobs SET data = 'changed' WHERE sha256 = ?", mine.sha256);
  assert.throws(() => engine.store.content(a.id, mine.id), /checksum/);
});

test('one large colony: many agents, few workers', async (t) => {
  for (const size of [10, 100, 500, 1000]) {
    const { engine, db, close } = setup(t, { settings: { colonySize: size, maxWorkers: 6 } });
    assert.equal(engine.store.agents().length, size);
    assert.equal(new Set(engine.store.agents().map((a) => a.name)).size, size, 'every name is different');
    const n = Math.min(size, 600);
    const roles = ['researcher', 'analyst', 'developer', 'verifier'] as const;
    const m = await engine.finished(launch(engine, [...Array.from({ length: n }, (_, i) => simTask(`t${i}`, i >= 50 ? [`t${i - 50}`] : [], { role: roles[i % 4]! }, 1)), fileTask([`t${n - 1}`])]).id);
    assert.equal(m.state, 'completed');
    assert.ok(engine.peak.workers <= 6);
    const took = db.get('SELECT count(DISTINCT agent_id) AS n FROM attempts')!.n as number;
    if (size >= 100) assert.ok(took > size * 0.4, `${took} of ${size} agents took part`);
    await close();
  }
});

test('a mission with one agent covers every role with it', async (t) => {
  const { engine, db } = setup(t);
  const m = await engine.finished(launch(engine, [simTask('a'), simTask('b', [], { role: 'developer' }), fileTask(['a', 'b'])], { maxAgents: 1 }).id);
  assert.equal(m.state, 'completed');
  assert.equal(db.get('SELECT count(DISTINCT agent_id) AS n FROM attempts')!.n, 1);
});

test('shrinking and growing the colony keeps the residents and their history', async (t) => {
  const { engine } = setup(t, { settings: { colonySize: 60 } });
  const before = engine.store.agents().map((a) => a.id);
  engine.saveSettings({ ...engine.settings, colonySize: 20 });
  assert.equal(engine.store.agents().length, 20);
  engine.saveSettings({ ...engine.settings, colonySize: 60 });
  assert.deepEqual(engine.store.agents().map((a) => a.id), before);
});

test('the journal cannot be rewritten, and a rolled-back change leaves no event', (t) => {
  const { db } = setup(t);
  assert.throws(() => db.run("UPDATE events SET type = 'x'"), /append-only/);
  const seq = db.lastSeq();
  const seen: unknown[] = [];
  db.subscribe((e) => seen.push(...e));
  assert.throws(() => db.tx(() => { db.event('test', {}); throw new Error('no'); }));
  assert.equal(db.lastSeq(), seq);
  assert.equal(seen.length, 0);
});

test('when a role is fully busy another agent stands in, so workers do not sit idle', async (t) => {
  const { engine, db } = setup(t, { settings: { colonySize: 10, maxWorkers: 4 } });
  await engine.finished(launch(engine, [...Array.from({ length: 12 }, (_, i) => simTask(`t${i}`, [], {}, 15)), fileTask(['t0'])]).id);
  assert.equal(engine.peak.workers, 4);
  assert.ok((db.get("SELECT count(*) AS n FROM events WHERE type = 'task.assigned' AND json_extract(data, '$.standIn') = 1")!.n as number) > 0);
  assert.equal(db.get("SELECT count(*) AS n FROM attempts a JOIN agents g ON g.id = a.agent_id WHERE g.role = 'courier'")!.n, 0);
});
