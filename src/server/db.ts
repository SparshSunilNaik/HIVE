import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { HiveError } from './errors.ts';
import type { HiveEvent } from '../shared/contracts.ts';

const MIGRATIONS: string[] = [
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE custom_roles (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, base TEXT NOT NULL, instructions TEXT NOT NULL, model TEXT) STRICT;
  CREATE TABLE agents (
    id TEXT PRIMARY KEY, idx INTEGER NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL,
    custom_role TEXT REFERENCES custom_roles(id) ON DELETE SET NULL, seed INTEGER NOT NULL,
    active INTEGER NOT NULL DEFAULT 1, completed INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE missions (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, objective TEXT NOT NULL, constraints TEXT NOT NULL, acceptance TEXT NOT NULL,
    strategy TEXT NOT NULL, mode TEXT NOT NULL, template TEXT, state TEXT NOT NULL, budget TEXT NOT NULL, usage TEXT NOT NULL,
    required_scopes TEXT NOT NULL, granted_scopes TEXT NOT NULL, workspace TEXT, plan_hash TEXT, plan_note TEXT, seed INTEGER NOT NULL,
    model TEXT, outcome TEXT, error TEXT, experiment_id TEXT, options TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER, running_since INTEGER
  ) STRICT;
  CREATE INDEX missions_state ON missions(state);
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY, mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE, key TEXT NOT NULL, ord INTEGER NOT NULL,
    spec TEXT NOT NULL, priority INTEGER NOT NULL, executor TEXT NOT NULL, role TEXT NOT NULL, state TEXT NOT NULL,
    attempt INTEGER NOT NULL DEFAULT 0, lease TEXT, agent_id TEXT REFERENCES agents(id), model TEXT, error TEXT, feedback TEXT,
    artifact_id TEXT, replaced_by TEXT, approved INTEGER NOT NULL DEFAULT 0,
    ready_at INTEGER, retry_at INTEGER, started_at INTEGER, finished_at INTEGER,
    UNIQUE (mission_id, key)
  ) STRICT;
  CREATE INDEX tasks_queue ON tasks(state, mission_id, priority DESC, ord);
  CREATE TABLE deps (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, needs TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    PRIMARY KEY (task_id, needs)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX deps_needs ON deps(needs);
  CREATE TABLE attempts (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, attempt INTEGER NOT NULL, lease TEXT NOT NULL, agent_id TEXT,
    state TEXT NOT NULL, error_code TEXT, error TEXT, started_at INTEGER NOT NULL, finished_at INTEGER,
    prompt_tokens INTEGER, completion_tokens INTEGER, PRIMARY KEY (task_id, attempt)
  ) STRICT;
  CREATE TABLE blobs (sha256 TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;
  CREATE TABLE artifacts (
    id TEXT PRIMARY KEY, mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE, task_id TEXT, agent_id TEXT,
    name TEXT NOT NULL, kind TEXT NOT NULL, media_type TEXT NOT NULL, version INTEGER NOT NULL, sha256 TEXT NOT NULL REFERENCES blobs(sha256),
    bytes INTEGER NOT NULL, sources TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (mission_id, name, version)
  ) STRICT;
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY, mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE, type TEXT NOT NULL,
    from_agent TEXT, to_agent TEXT, courier TEXT, from_task TEXT, to_task TEXT, artifact_id TEXT, summary TEXT NOT NULL, at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX messages_mission ON messages(mission_id);
  CREATE TABLE verifications (
    id INTEGER PRIMARY KEY, mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE, task_id TEXT NOT NULL, attempt INTEGER NOT NULL,
    name TEXT NOT NULL, method TEXT NOT NULL, verdict TEXT NOT NULL, detail TEXT NOT NULL, at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX verifications_mission ON verifications(mission_id);
  CREATE TABLE events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, type TEXT NOT NULL, mission_id TEXT, task_id TEXT, agent_id TEXT, data TEXT NOT NULL
  ) STRICT;
  CREATE INDEX events_mission ON events(mission_id, seq);
  CREATE INDEX events_agent ON events(agent_id, seq);
  CREATE TRIGGER events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'the journal is append-only'); END;
  CREATE TABLE experiments (
    id TEXT PRIMARY KEY, suite TEXT NOT NULL, title TEXT NOT NULL, state TEXT NOT NULL, config TEXT NOT NULL,
    results TEXT NOT NULL, error TEXT, created_at INTEGER NOT NULL, finished_at INTEGER
  ) STRICT;
  `,
  // 1.0: missions that programs ask for, and external coding tools.
  `
  ALTER TABLE missions ADD COLUMN origin TEXT NOT NULL DEFAULT 'owner';
  ALTER TABLE missions ADD COLUMN client TEXT;
  ALTER TABLE missions ADD COLUMN parent_mission TEXT;
  ALTER TABLE missions ADD COLUMN depth INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE missions ADD COLUMN requested_at INTEGER;
  CREATE INDEX missions_parent ON missions(parent_mission) WHERE parent_mission IS NOT NULL;
  ALTER TABLE attempts ADD COLUMN info TEXT;
  CREATE TABLE jobs (
    lease TEXT PRIMARY KEY, mission_id TEXT NOT NULL, task_id TEXT NOT NULL, folder TEXT NOT NULL,
    pid INTEGER, started TEXT, at INTEGER NOT NULL
  ) STRICT;
  `,
];

export type Param = string | number | null;

export const SCHEMA_VERSION = MIGRATIONS.length;

/** One SQLite connection. Events written inside a transaction are published only after it commits. */
export class Db {
  readonly path: string;
  private readonly raw: DatabaseSync;
  get open(): boolean { return this.raw.isOpen; }
  private readonly cache = new Map<string, StatementSync>();
  private depth = 0;
  private outbox: HiveEvent[] = [];
  private listeners = new Set<(events: HiveEvent[]) => void>();
  eventCount = 0;

  constructor(path: string) {
    this.path = path;
    this.raw = new DatabaseSync(path);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
    this.migrate();
  }

  private migrate(): void {
    const { user_version: from } = this.raw.prepare('PRAGMA user_version').get() as { user_version: number };
    if (from > MIGRATIONS.length) throw new HiveError('internal', 'This data was written by a newer HIVE. Update HIVE to open it.');
    for (let v = from; v < MIGRATIONS.length; v++) {
      this.raw.exec('BEGIN IMMEDIATE');
      try {
        this.raw.exec(MIGRATIONS[v]!);
        this.raw.exec(`PRAGMA user_version = ${v + 1}`);
        this.raw.exec('COMMIT');
      } catch (error) {
        this.raw.exec('ROLLBACK');
        throw error;
      }
    }
  }

  private statement(sql: string): StatementSync {
    let found = this.cache.get(sql);
    if (!found) this.cache.set(sql, (found = this.raw.prepare(sql)));
    return found;
  }

  all<T = Record<string, any>>(sql: string, ...params: Param[]): T[] { return this.statement(sql).all(...params) as T[]; }
  get<T = Record<string, any>>(sql: string, ...params: Param[]): T | undefined { return this.statement(sql).get(...params) as T | undefined; }
  /** Returns the number of changed rows. */
  run(sql: string, ...params: Param[]): number { return Number(this.statement(sql).run(...params).changes); }

  tx<T>(work: () => T): T {
    if (this.depth > 0) return work();
    this.raw.exec('BEGIN IMMEDIATE');
    this.depth = 1;
    let result: T;
    try {
      result = work();
      this.raw.exec('COMMIT');
    } catch (error) {
      this.raw.exec('ROLLBACK');
      this.outbox = [];
      throw error;
    } finally {
      this.depth = 0;
    }
    this.publish();
    return result;
  }

  /** Appends to the journal. */
  event(type: string, ids: { mission?: string | null; task?: string | null; agent?: string | null }, data: Record<string, unknown> = {}): void {
    const at = Date.now();
    const { mission = null, task = null, agent = null } = ids;
    const row = this.get<{ seq: number }>(
      'INSERT INTO events (at, type, mission_id, task_id, agent_id, data) VALUES (?, ?, ?, ?, ?, ?) RETURNING seq',
      at, type, mission, task, agent, JSON.stringify(data));
    this.eventCount++;
    this.outbox.push({ seq: row!.seq, at, type, missionId: mission, taskId: task, agentId: agent, data });
    if (this.depth === 0) this.publish();
  }

  private publish(): void {
    if (!this.outbox.length) return;
    const events = this.outbox;
    this.outbox = [];
    for (const listener of this.listeners) {
      try { listener(events); } catch (error) { console.error('event listener failed:', error); }
    }
  }

  subscribe(listener: (events: HiveEvent[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  lastSeq(): number { return this.get<{ s: number | null }>('SELECT max(seq) AS s FROM events')?.s ?? 0; }

  /** Writes a consistent copy while HIVE keeps running. */
  backupTo(path: string): void { this.raw.prepare('VACUUM INTO ?').run(path); }

  integrity(): string { return (this.get<{ integrity_check: string }>('PRAGMA integrity_check'))!.integrity_check; }

  close(): void {
    this.cache.clear();
    this.raw.close();
  }
}

export function eventFromRow(row: Record<string, any>): HiveEvent {
  return { seq: row.seq, at: row.at, type: row.type, missionId: row.mission_id, taskId: row.task_id, agentId: row.agent_id, data: JSON.parse(row.data) };
}
