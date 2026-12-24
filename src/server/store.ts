import { createHash, randomUUID } from 'node:crypto';
import { DEFAULT_BUDGET } from '../shared/contracts.ts';
import type { Agent, Artifact, CustomRole, Mission, Task, TaskSpec, Usage, Verification } from '../shared/contracts.ts';
import type { Db, Param } from './db.ts';
import { HiveError } from './errors.ts';

export const newId = (prefix: string): string => `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
export const EMPTY_USAGE: Usage = { modelCalls: 0, promptTokens: 0, completionTokens: 0, retries: 0, replans: 0, messages: 0, outputBytes: 0, activeMs: 0, harnessRuns: 0, harnessTokens: 0 };

type Row = Record<string, any>;

export function toMission(r: Row): Mission {
  // Missions from before 1.0 lack the newer fields.
  const usage: Usage = { ...EMPTY_USAGE, ...JSON.parse(r.usage) };
  if (r.running_since) usage.activeMs += Date.now() - r.running_since;
  return {
    id: r.id, title: r.title, objective: r.objective, constraints: JSON.parse(r.constraints), acceptance: JSON.parse(r.acceptance),
    strategy: r.strategy, mode: r.mode, template: r.template, state: r.state, budget: { ...DEFAULT_BUDGET, ...JSON.parse(r.budget) }, usage,
    requiredScopes: JSON.parse(r.required_scopes), grantedScopes: JSON.parse(r.granted_scopes), workspace: r.workspace, planHash: r.plan_hash,
    planNote: r.plan_note, seed: r.seed, model: r.model, outcome: r.outcome, error: r.error, experimentId: r.experiment_id,
    origin: r.origin, client: r.client, parentMission: r.parent_mission, depth: r.depth, harnesses: JSON.parse(r.options).harnesses ?? {}, requestedAt: r.requested_at,
    createdAt: r.created_at, startedAt: r.started_at, finishedAt: r.finished_at,
  };
}

/** The simulation script stays on the server, so a rehearsal does not reveal its ending. */
export function toTask(r: Row): Task {
  const { sim: _sim, ...spec } = JSON.parse(r.spec) as TaskSpec;
  return {
    ...spec, id: r.id, missionId: r.mission_id, state: r.state, attempt: r.attempt, agentId: r.agent_id, model: r.model, error: r.error,
    artifactId: r.artifact_id, replacedBy: r.replaced_by, readyAt: r.ready_at, startedAt: r.started_at, finishedAt: r.finished_at,
  };
}

export const toAgent = (r: Row): Agent => ({ id: r.id, name: r.name, role: r.role, customRole: r.custom_role, seed: r.seed, completed: r.completed, failed: r.failed });
export const toArtifact = (r: Row): Artifact => ({ id: r.id, missionId: r.mission_id, taskId: r.task_id, agentId: r.agent_id, name: r.name, kind: r.kind, mediaType: r.media_type, version: r.version, sha256: r.sha256, bytes: r.bytes, sources: JSON.parse(r.sources), createdAt: r.created_at });
export const toVerification = (r: Row): Verification => ({ id: r.id, missionId: r.mission_id, taskId: r.task_id, attempt: r.attempt, check: r.name, method: r.method, verdict: r.verdict, detail: r.detail, at: r.at });
export const toRole = (r: Row): CustomRole => ({ id: r.id, name: r.name, base: r.base, instructions: r.instructions, model: r.model });

export class Store {
  readonly db: Db;
  constructor(db: Db) { this.db = db; }

  missionRow(id: string): Row {
    const row = this.db.get('SELECT * FROM missions WHERE id = ?', id);
    if (!row) throw new HiveError('not_found', 'This mission does not exist.');
    return row;
  }
  mission(id: string): Mission { return toMission(this.missionRow(id)); }
  taskRow(id: string): Row {
    const row = this.db.get('SELECT * FROM tasks WHERE id = ?', id);
    if (!row) throw new HiveError('not_found', 'This task does not exist.');
    return row;
  }
  tasks(missionId: string): Task[] { return this.db.all('SELECT * FROM tasks WHERE mission_id = ? ORDER BY ord', missionId).map(toTask); }
  agentName(id: string): string | null { return this.db.get<{ name: string }>('SELECT name FROM agents WHERE id = ?', id)?.name ?? null; }
  agents(): Agent[] { return this.db.all('SELECT * FROM agents WHERE active = 1 ORDER BY idx').map(toAgent); }
  roles(): CustomRole[] { return this.db.all('SELECT * FROM custom_roles ORDER BY name').map(toRole); }
  artifacts(missionId: string): Artifact[] { return this.db.all('SELECT * FROM artifacts WHERE mission_id = ? ORDER BY created_at, rowid', missionId).map(toArtifact); }
  verifications(missionId: string): Verification[] { return this.db.all('SELECT * FROM verifications WHERE mission_id = ? ORDER BY id', missionId).map(toVerification); }

  /** Reads an artifact. The mission is part of the lookup, so an id from another mission finds nothing. */
  content(missionId: string, artifactId: string): { artifact: Artifact; text: string } {
    const row = this.db.get('SELECT a.*, b.data FROM artifacts a JOIN blobs b ON b.sha256 = a.sha256 WHERE a.id = ? AND a.mission_id = ?', artifactId, missionId);
    if (!row) throw new HiveError('not_found', 'This artifact does not exist in this mission.');
    if (sha256(row.data) !== row.sha256) throw new HiveError('internal', 'The stored content no longer matches its checksum.');
    return { artifact: toArtifact(row), text: row.data };
  }

  /** Adds a new version. Earlier versions are never changed. With `expected`, a concurrent write is a conflict. */
  putArtifact(a: { missionId: string; taskId: string | null; agentId: string | null; name: string; kind: Artifact['kind']; mediaType: string; text: string; sources: string[] }, expected?: number): Artifact {
    return this.db.tx(() => {
      const current = this.db.get<{ v: number | null }>('SELECT max(version) AS v FROM artifacts WHERE mission_id = ? AND name = ?', a.missionId, a.name)!.v ?? 0;
      if (expected !== undefined && expected !== current) throw new HiveError('conflict', `"${a.name}" is at version ${current}, not ${expected}.`);
      const hash = sha256(a.text);
      const id = newId('art');
      const bytes = Buffer.byteLength(a.text);
      this.db.run('INSERT INTO blobs (sha256, data) VALUES (?, ?) ON CONFLICT DO NOTHING', hash, a.text);
      this.db.run('INSERT INTO artifacts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, a.missionId, a.taskId, a.agentId, a.name, a.kind, a.mediaType, current + 1, hash, bytes, JSON.stringify(a.sources), Date.now());
      this.db.event('artifact.created', { mission: a.missionId, task: a.taskId, agent: a.agentId }, { id, name: a.name, kind: a.kind, version: current + 1, bytes });
      return toArtifact(this.db.get('SELECT * FROM artifacts WHERE id = ?', id)!);
    });
  }

  patchMission(id: string, fields: Record<string, Param>): void {
    const keys = Object.keys(fields);
    this.db.run(`UPDATE missions SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(fields), id);
  }

  addUsage(id: string, add: Partial<Usage>): Usage {
    const usage: Usage = { ...EMPTY_USAGE, ...JSON.parse(this.missionRow(id).usage) };
    for (const [key, value] of Object.entries(add)) usage[key as keyof Usage] += value;
    this.db.run('UPDATE missions SET usage = ? WHERE id = ?', JSON.stringify(usage), id);
    return usage;
  }
}
