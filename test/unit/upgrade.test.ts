/** Opens data that the published 0.9.0-rc.1 wrote. The file was made with the code of that version. */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { DEFAULT_BUDGET, DEFAULT_SETTINGS } from '../../src/shared/contracts.ts';
import { backupBeforeUpgrade, listBackups, restoreBackup } from '../../src/server/backup.ts';
import { Db, SCHEMA_VERSION } from '../../src/server/db.ts';
import { setup, tempDir, until } from './helpers.ts';

function old(t: TestContext): { dir: string; path: string; before: Record<string, unknown[]> } {
  const dir = join(tempDir(t), 'data');
  mkdirSync(dir);
  const path = join(dir, 'hive.db');
  writeFileSync(path, gunzipSync(readFileSync(join(import.meta.dirname, '../fixtures/colony-0.9.0-rc.1.db.gz'))));
  const raw = new DatabaseSync(path);
  const before = Object.fromEntries(['agents', 'missions', 'tasks', 'attempts', 'artifacts', 'blobs', 'verifications', 'messages', 'events', 'settings'].map((name) => [name, raw.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()]));
  assert.equal((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 1);
  raw.close();
  return { dir, path, before };
}

test('nothing that the old version stored is lost or changed', (t) => {
  const { path, before } = old(t);
  const db = new Db(path);
  t.after(() => db.close());
  assert.equal(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version, SCHEMA_VERSION);
  assert.equal(db.integrity(), 'ok');
  for (const [table, rows] of Object.entries(before)) {
    const now = db.all(`SELECT * FROM ${table} ORDER BY rowid`);
    assert.equal(now.length, rows.length, table);
    rows.forEach((row, i) => { for (const [k, v] of Object.entries(row as object)) assert.deepEqual(now[i]![k], v, `${table}.${k}`); });
  }
});

test('the old colony, its missions and settings work in the new version', async (t) => {
  const { path } = old(t);
  const { engine } = setup(t, { path });
  assert.ok(engine.store.agents().some((a) => a.name === 'Old Friend'));
  assert.ok(engine.store.roles().some((r) => r.name === 'Baker'));
  assert.equal(engine.settings.colonySize, 24);
  assert.equal(engine.settings.lowPower, true);
  assert.deepEqual(engine.settings.harnesses, DEFAULT_SETTINGS.harnesses, 'new tools stay off');
  assert.equal(engine.settings.externalStart, 'ask');
  const missions = engine.db.all<{ id: string }>('SELECT id FROM missions').map((r) => engine.store.mission(r.id));
  assert.equal(missions.length, 5);
  for (const m of missions) {
    assert.deepEqual([m.origin, m.parentMission, m.depth, m.harnesses, m.usage.harnessRuns, m.budget.maxHarnessRuns], ['owner', null, 0, {}, 0, DEFAULT_BUDGET.maxHarnessRuns]);
    const d = engine.detail(m.id);
    for (const a of d.artifacts) assert.ok(engine.store.content(m.id, a.id).text.length > 0);
    if (m.state === 'completed') assert.ok(d.artifacts.some((a) => a.kind === 'deliverable'));
  }
  // A paused mission goes on, and a plan that was reviewed in the old version can still start.
  const paused = missions.find((m) => m.state === 'paused')!;
  const done = () => engine.store.tasks(paused.id).filter((x) => x.state === 'succeeded').length;
  const was = done();
  engine.resume(paused.id);
  const planned = missions.find((m) => m.state === 'planned')!;
  engine.start(planned.id, planned.planHash!, planned.requiredScopes);
  assert.equal((await engine.finished(planned.id, true)).state, 'completed');
  await until(() => done() > was, 15_000);
});

test('the data is saved before the update, and the old version could open that copy', (t) => {
  const { dir, path, before } = old(t);
  const name = backupBeforeUpgrade(dir)!;
  assert.deepEqual(listBackups(dir).map((b) => b.name), [name]);
  const copy = new DatabaseSync(join(dir, 'backups', name), { readOnly: true });
  assert.equal((copy.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 1);
  assert.equal(copy.prepare('SELECT * FROM events').all().length, before.events!.length);
  copy.close();
  const db = new Db(path);
  db.run('DELETE FROM missions');
  db.close();
  assert.equal(backupBeforeUpgrade(dir), null, 'only once');
  restoreBackup(dir, name);
  const back = new Db(path);
  assert.equal(back.all('SELECT * FROM missions').length, 5);
  back.close();
});

test('a new folder needs no backup', (t) => assert.equal(backupBeforeUpgrade(tempDir(t)), null));
