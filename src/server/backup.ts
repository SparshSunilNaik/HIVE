import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Db, SCHEMA_VERSION } from './db.ts';
import { HiveError } from './errors.ts';

export interface BackupInfo { name: string; bytes: number; createdAt: number }
const NAME = /^hive-[0-9T-]{15,30}\.db$/;

function newBackup(dataDir: string): { name: string; path: string } {
  const dir = join(dataDir, 'backups');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = `hive-${new Date().toISOString().replace(/[:.]/g, '-').replace('Z', '')}.db`;
  return { name, path: join(dir, name) };
}

/** Before a newer HIVE changes the form of the data, it saves the data as it is. The old version can still open that file. */
export function backupBeforeUpgrade(dataDir: string): string | null {
  const file = join(dataDir, 'hive.db');
  if (!existsSync(file)) return null;
  const old = new DatabaseSync(file);
  try {
    const { user_version: version } = old.prepare('PRAGMA user_version').get() as { user_version: number };
    if (version === 0 || version >= SCHEMA_VERSION) return null;
    const { name, path } = newBackup(dataDir);
    old.prepare('VACUUM INTO ?').run(path);
    chmodSync(path, 0o600);
    const copy = new DatabaseSync(path, { readOnly: true });
    const count = (d: DatabaseSync) => JSON.stringify(['missions', 'tasks', 'artifacts', 'events', 'agents'].map((t) => (d.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n));
    const good = (copy.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check === 'ok' && count(copy) === count(old);
    copy.close();
    if (!good) { rmSync(path); throw new HiveError('internal', 'HIVE could not save your data before the update, so it changed nothing.'); }
    return name;
  } finally { old.close(); }
}

export function createBackup(db: Db, dataDir: string): BackupInfo {
  const { name, path } = newBackup(dataDir);
  db.backupTo(path);
  chmodSync(path, 0o600);
  const copy = new Db(path);
  const state = copy.integrity();
  copy.close();
  for (const suffix of ['-wal', '-shm']) rmSync(path + suffix, { force: true });
  if (state !== 'ok') { rmSync(path); throw new HiveError('internal', 'The backup did not pass its integrity check.'); }
  db.event('backup.created', {}, { name });
  return { name, bytes: statSync(path).size, createdAt: Date.now() };
}

export function listBackups(dataDir: string): BackupInfo[] {
  const dir = join(dataDir, 'backups');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => NAME.test(n)).map((name) => { const s = statSync(join(dir, name)); return { name, bytes: s.size, createdAt: s.mtimeMs }; }).sort((a, b) => b.createdAt - a.createdAt);
}

/** Replaces the data with a backup while HIVE is stopped. The replaced data is kept beside it. */
export function restoreBackup(dataDir: string, name: string): string {
  const file = basename(name);
  const from = join(dataDir, 'backups', file);
  if (!NAME.test(file) || !existsSync(from)) throw new HiveError('not_found', `There is no backup named "${name}".`);
  const target = join(dataDir, 'hive.db');
  const incoming = `${target}.incoming`;
  copyFileSync(from, incoming);
  const check = new Db(incoming);
  const state = check.integrity();
  check.close();
  for (const suffix of ['-wal', '-shm']) rmSync(incoming + suffix, { force: true });
  if (state !== 'ok') { rmSync(incoming); throw new HiveError('internal', 'This backup is damaged, so nothing was changed.'); }
  const kept = `${target}.before-restore-${Date.now()}`;
  if (existsSync(target)) {
    // Folds the write-ahead log into the file. A damaged file cannot be opened, and is the best reason to restore.
    try { new Db(target).close(); } catch { /* kept as it is */ }
    renameSync(target, kept);
  }
  for (const suffix of ['-wal', '-shm']) if (existsSync(target + suffix)) renameSync(target + suffix, kept + suffix);
  renameSync(incoming, target);
  chmodSync(target, 0o600);
  return kept;
}
