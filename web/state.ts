import type { Agent, CustomRole, ExecutorKind, HarnessId, HiveEvent, Mission, RoleId, Runtime, Settings, Snapshot, TaskState } from '../src/shared/contracts.ts';

/** What the colony needs to know about a task. Built from events, so live view and replay share it. */
export interface TaskView {
  id: string; missionId: string; key: string; title: string; role: RoleId; dependsOn: string[]; executor: ExecutorKind; priority: number;
  state: TaskState; attempt: number; agentId: string | null; replacedBy: string | null; verifies?: string; startedAt: number | null; error: string | null; gate?: boolean; harness?: { id: HarnessId };
}

export interface World {
  agents: Map<string, Agent>;
  tasks: Map<string, TaskView>;
  missions: Map<string, Mission>;
  /** The task an agent works on now. Planners that draft a plan have the mission id instead. */
  work: Map<string, string>;
}

const view = (t: any): TaskView => ({ id: t.id, missionId: t.missionId, key: t.key, title: t.title, role: t.role, dependsOn: t.dependsOn, executor: t.executor, priority: t.priority, state: t.state, attempt: t.attempt, agentId: t.agentId, replacedBy: t.replacedBy, verifies: t.verifies, gate: t.gate, harness: t.harness, startedAt: t.startedAt ?? null, error: t.error ?? null });

export function worldFrom(s: Pick<Snapshot, 'agents' | 'missions' | 'tasks'>): World {
  const w: World = { agents: new Map(s.agents.map((a) => [a.id, a])), tasks: new Map(s.tasks.map((t) => [t.id, view(t)])), missions: new Map(s.missions.map((m) => [m.id, m])), work: new Map() };
  for (const t of w.tasks.values()) if (t.state === 'running' && t.agentId) w.work.set(t.agentId, t.id);
  return w;
}

const STATES: Record<string, TaskState> = {
  'task.ready': 'ready', 'task.awaiting_approval': 'awaiting_approval', 'task.approved': 'ready', 'task.started': 'running', 'task.retry': 'retry_wait', 'task.interrupted': 'ready',
  'task.succeeded': 'succeeded', 'task.failed': 'failed', 'task.blocked': 'blocked', 'task.cancelled': 'cancelled',
};
const MISSION: Record<string, Mission['state']> = {
  'mission.planned': 'planned', 'mission.started': 'running', 'mission.paused': 'paused', 'mission.resumed': 'running', 'mission.completed': 'completed', 'mission.failed': 'failed', 'mission.cancelled': 'cancelled',
};

/** Applies one recorded event. The same function serves the live view and the replay. */
export function apply(w: World, e: HiveEvent): void {
  const m = e.missionId ? w.missions.get(e.missionId) : undefined;
  if (m && MISSION[e.type]) {
    m.state = MISSION[e.type]!;
    if (e.type === 'mission.started') m.startedAt = e.at;
    if (e.type === 'mission.completed') { m.outcome = e.data.outcome; m.finishedAt = e.at; }
    if (e.type === 'mission.failed') { m.error = e.data.error; m.finishedAt = e.at; }
    if (e.type === 'mission.cancelled') m.finishedAt = e.at;
    if (e.type === 'mission.paused') m.error = e.data.reason;
    if (e.type === 'mission.resumed') m.error = null;
    if (e.type === 'mission.started' || m.finishedAt) m.requestedAt = null;
  }
  if (e.type === 'mission.planned' || e.type === 'mission.replanned') {
    for (const t of e.data.tasks) {
      const old = w.tasks.get(t.id);
      w.tasks.set(t.id, { ...view(t), startedAt: old?.startedAt ?? null });
    }
  }
  if (m && e.type === 'mission.requested') m.requestedAt = e.at;
  if (e.type === 'mission.deleted') { w.missions.delete(e.data.id); for (const t of [...w.tasks.values()]) if (t.missionId === e.data.id) w.tasks.delete(t.id); }
  if (e.type === 'agent.renamed') { const a = w.agents.get(e.agentId!); if (a) w.agents.set(a.id, { ...a, name: e.data.name }); }
  if (e.type === 'plan.started' && e.agentId) w.work.set(e.agentId, e.missionId!);
  if (e.type === 'plan.ended' && e.agentId) w.work.delete(e.agentId);

  const t = e.taskId ? w.tasks.get(e.taskId) : undefined;
  if (!t) return;
  if (e.type === 'task.assigned') { t.agentId = e.agentId; t.attempt = e.data.attempt; w.work.set(e.agentId!, t.id); }
  const next = STATES[e.type];
  if (!next) return;
  t.state = next;
  if (next === 'running') { t.startedAt = e.at; t.error = null; }
  else if (t.agentId && w.work.get(t.agentId) === t.id) w.work.delete(t.agentId);
  if (e.data.reason) t.error = e.data.reason;
  if (e.type === 'task.retry' || e.type === 'task.failed') { const a = w.agents.get(e.agentId ?? ''); if (a) a.failed++; }
  if (e.type === 'task.succeeded') { t.error = null; const a = w.agents.get(t.agentId!); if (a) a.completed++; }
}

/** Forgets the tasks of missions that ended, except the latest one. The mission page loads them again when it needs them. */
export function forget(w: World): void {
  const ended = [...w.missions.values()].filter((m) => ['completed', 'failed', 'cancelled'].includes(m.state)).sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
  const old = new Set(ended.slice(1).map((m) => m.id));
  for (const t of w.tasks.values()) if (old.has(t.missionId)) w.tasks.delete(t.id);
}

export interface Progress { total: number; done: number; failed: number; running: number; waiting: number }
export function progress(w: World, missionId: string): Progress {
  const p: Progress = { total: 0, done: 0, failed: 0, running: 0, waiting: 0 };
  for (const t of w.tasks.values()) {
    if (t.missionId !== missionId || t.replacedBy) continue;
    p.total++;
    if (t.state === 'succeeded') p.done++;
    else if (t.state === 'running') p.running++;
    else if (['failed', 'blocked', 'cancelled'].includes(t.state)) p.failed++;
    else p.waiting++;
  }
  return p;
}

export type { Agent, CustomRole, Runtime, Settings };
