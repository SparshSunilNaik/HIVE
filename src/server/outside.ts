import { realpathSync } from 'node:fs';
import { HARNESS_IDS, LIMITS, VERSION, isTerminalMission, type Budget, type CreateMission, type HarnessId, type Mission, type PermissionScope, type TaskSpec } from '../shared/contracts.ts';
import { HARNESSES } from '../harness/registry.ts';
import { isInside } from '../harness/workspace.ts';
import { checkWorkspace } from '../tools/files.ts';
import { advise } from './advise.ts';
import type { Engine, Origin } from './engine.ts';
import { HiveError } from './errors.ts';
import { parseProposal } from './patches.ts';
import { TEMPLATES } from './templates.ts';

/** Who is asking. `owner`: holds the access key of HIVE. `program`: holds the client key, which can do much less. */
export interface Caller { who: 'owner' | 'program'; via: 'cli' | 'mcp'; client: string | null; parent: string | null }
export interface OutsideCall { params: string[]; query: URLSearchParams; caller: Caller; signal: AbortSignal; body<T>(schema: 'create' | 'start' | 'advise'): Promise<T> }
type Handler = (c: OutsideCall) => unknown;

/** Missions of programs that have not ended. More would only fill the page of the owner. */
const MAX_OPEN = 20;
const STRATEGIES = {
  direct: 'One agent answers. Best for small questions.', pipeline: 'Each step builds on the one before it.', map_reduce: 'Parts are handled at the same time, then combined. Good for long documents.',
  planner_executor_verifier: 'A model drafts a plan that the owner reviews, and every step is checked.', competing: 'Several agents propose an answer, and a critic compares them.', hierarchical: 'Readers work in small groups, and each group has a lead who sums up.',
} as const;

/**
 * Version 1 of the API for other programs: the command line and the MCP server use nothing else.
 * A program sees only missions that programs created, names only folders that the owner has listed,
 * and can ask for a start but not give one.
 */
export function outsideRoutes(engine: Engine, o: { dataDir: string; exportMission: (id: string, format: string) => { name: string; mediaType: string; text: string } }): [string, RegExp, Handler][] {
  const { store, db } = engine;
  const id = '([a-z]+_[a-f0-9]{16})';

  const mission = (c: OutsideCall): Mission => {
    const m = store.mission(c.params[0]!);
    // The same answer as for a mission that does not exist: the owner's other work is nobody's business.
    if (c.caller.who === 'program' && m.origin === 'owner') throw new HiveError('not_found', 'This mission does not exist.');
    return m;
  };
  const counts = (missionId: string): Record<string, number> => Object.fromEntries(db.all<{ state: string; n: number }>('SELECT state, count(*) AS n FROM tasks WHERE mission_id = ? GROUP BY state', missionId).map((r) => [r.state, r.n]));
  const next = (m: Mission): string => {
    if (m.state === 'planning') return 'A model is drafting the plan. Ask again in a moment.';
    if (m.state === 'planned') return m.requestedAt ? 'The owner has been asked. They approve or decline the start in HIVE.' : 'Read the plan, then ask for a start with its plan_hash.';
    if (m.state === 'running') return 'Work is going on. Wait for it, or ask again later.';
    if (m.state === 'paused') return m.error ? `It is paused. ${m.error} The owner can change limits in HIVE.` : 'It is paused. Resume it to go on.';
    if (m.state === 'completed') return 'It is finished. Read the deliverable, and look at the checks before you rely on it.';
    return m.error ?? 'It has ended without a result.';
  };
  const view = (m: Mission) => ({
    id: m.id, title: m.title, objective: m.objective, state: m.state, outcome: m.outcome, outcome_means: m.outcome ? OUTCOME[m.outcome] : null, strategy: m.strategy, template: m.template, mode: m.mode, note: m.planNote, error: m.error,
    plan_hash: m.planHash, permissions: m.requiredScopes, waiting_for_owner: m.state === 'planned' && !!m.requestedAt, coding_tools: m.harnesses, tasks: counts(m.id),
    usage: { model_calls: m.usage.modelCalls, model_tokens: m.usage.promptTokens + m.usage.completionTokens, tool_runs: m.usage.harnessRuns, tool_tokens: m.usage.harnessTokens, active_seconds: Math.round(m.usage.activeMs / 1000) },
    parent: m.parentMission, created_at: new Date(m.createdAt).toISOString(), finished_at: m.finishedAt ? new Date(m.finishedAt).toISOString() : null, next: next(m),
  });
  const planned = (t: TaskSpec) => ({ key: t.key, title: t.title, role: t.role, needs: t.dependsOn, done_by: t.harness ? HARNESSES[t.harness.id].label : t.executor, ...(t.harness ? { files: t.harness.access } : {}), ...(t.command ? { command: t.command } : {}), ...(t.optional ? { optional: true } : {}) });

  /** Turns what a program sends into a request that cannot exceed what the owner allows. */
  const allowed = (request: CreateMission, caller: Caller): CreateMission => {
    if (caller.who === 'owner') return request;
    const limit = engine.settings.budget;
    const budget = Object.fromEntries((Object.keys(limit) as (keyof Budget)[]).map((k) => [k, Math.min(limit[k], request.budget?.[k] ?? limit[k])])) as unknown as Budget;
    if (request.workspace) {
      const wanted = checkWorkspace(request.workspace, o.dataDir);
      const listed = engine.settings.workspaces.flatMap((w) => { try { return [realpathSync.native(w)]; } catch { return []; } });
      if (!listed.some((w) => isInside(w, wanted))) throw new HiveError('forbidden', 'Programs may not use this folder. The owner can allow it in HIVE: Settings, "Other programs", "Folders that programs may name".');
    }
    return { ...request, budget, allowRemoteDraft: false };
  };

  return [
    ['GET', /^\/api\/v1\/status$/, (c) => {
      const r = engine.runtime();
      const states = Object.fromEntries(db.all<{ state: string; n: number }>(`SELECT state, count(*) AS n FROM missions WHERE experiment_id IS NULL ${c.caller.who === 'program' ? "AND origin != 'owner'" : ''} GROUP BY state`).map((x) => [x.state, x.n]));
      return { version: VERSION, stopped_by_owner: r.halted, waiting_because: r.hold, agents: r.agents, workers: { busy: r.activeWorkers, limit: r.maxWorkers }, model_slots: { busy: r.activeModel, limit: r.maxModel }, coding_tools: { busy: r.activeHarness, limit: r.maxHarness }, queued_tasks: r.queued, missions: states, start_needs_owner: engine.settings.externalStart === 'ask' };
    }],
    ['GET', /^\/api\/v1\/executors$/, async (c) => {
      const status = await engine.harnesses(HARNESS_IDS, c.query.get('refresh') === '1' && c.caller.who === 'owner');
      return { executors: [
        { id: 'code', label: 'Ordinary code', kind: 'built in', ready: true, version: VERSION, note: 'Counts, compares, checks quotes and recomputes results. Needs no model.' },
        { id: 'model', label: 'Language model', kind: engine.settings.provider, ready: true, version: null, note: 'The model server that the owner chose. HIVE checks it when a mission is created.' },
        ...status.map((s) => {
          const h = HARNESSES[s.id];
          const set = engine.settings.harnesses[s.id];
          return { id: s.id, label: h.label, kind: 'coding tool', ready: s.installed && !s.problem && set.enabled, installed: s.installed, turned_on: set.enabled, version: s.version, uses: set.source === 'local' ? 'the model on this computer' : 'its own account', license: h.license, homepage: h.homepage, can: h.capabilities, limits: h.limits, note: s.problem ?? (set.enabled ? '' : 'The owner has not turned it on.') };
        }),
      ] };
    }],
    ['GET', /^\/api\/v1\/strategies$/, () => ({
      strategies: Object.entries(STRATEGIES).map(([k, about]) => ({ id: k, about })),
      templates: TEMPLATES.map((t) => ({ id: t.id, title: t.title, about: t.summary, needs: t.needs === 'folder' ? 'a folder' : t.needs === 'nothing' ? 'nothing' : t.needs === 'objective' ? 'an objective' : `input files (${t.needs})`, coding_tools: !!t.tools })),
    })],
    ['POST', /^\/api\/v1\/advise$/, async (c) => {
      const q = await c.body<{ objective: string; inputs?: { name: string; text: string }[]; workspace?: string }>('advise');
      const tools = HARNESS_IDS.filter((h) => engine.settings.harnesses[h].enabled);
      return { ...advise(c.caller.who === 'owner' ? db : null, { ...q, tools }), basis: 'Fixed rules. You can always choose something else.' };
    }],
    ['POST', /^\/api\/v1\/preview$/, async (c) => {
      const p = await engine.preview(allowed(await c.body<CreateMission>('create'), c.caller));
      return { title: p.title, strategy: p.strategy, mode: p.mode, note: p.note, permissions: p.scopes, coding_tools: p.harnesses, budget: p.budget, tasks: p.tasks?.map(planned) ?? null };
    }],
    ['GET', /^\/api\/v1\/missions$/, (c) => ({ missions: db.all<{ id: string }>(`SELECT id FROM missions WHERE experiment_id IS NULL ${c.caller.who === 'program' ? "AND origin != 'owner'" : ''} ORDER BY created_at DESC LIMIT 50`).map((r) => { const v = view(store.mission(r.id)); return { id: v.id, title: v.title, state: v.state, outcome: v.outcome, created_at: v.created_at, next: v.next }; }) })],
    ['POST', /^\/api\/v1\/missions$/, async (c) => {
      const request = allowed(await c.body<CreateMission>('create'), c.caller);
      if (c.caller.who === 'program' && db.get<{ n: number }>("SELECT count(*) AS n FROM missions WHERE origin != 'owner' AND state NOT IN ('completed', 'failed', 'cancelled')")!.n >= MAX_OPEN) throw new HiveError('limit_exceeded', `Programs already have ${MAX_OPEN} unfinished missions here. Cancel some first.`);
      const from: Origin | null = c.caller.who === 'program' ? { origin: c.caller.via, client: c.caller.client, parent: c.caller.parent } : null;
      return view(await engine.create(request, from));
    }],
    ['GET', new RegExp(`^/api/v1/missions/${id}$`), async (c) => {
      let m = mission(c);
      const until = Date.now() + Math.min(50, Math.max(0, Number(c.query.get('wait')) || 0)) * 1000;
      const settled = (x: Mission) => isTerminalMission(x.state) || x.state === 'paused' || (x.state === 'planned' && !x.requestedAt);
      while (!settled(m) && Date.now() < until && !c.signal.aborted) { await new Promise((r) => setTimeout(r, 250)); m = mission(c); }
      return view(m);
    }],
    ['GET', new RegExp(`^/api/v1/missions/${id}/tasks$`), (c) => {
      const m = mission(c);
      return { tasks: store.tasks(m.id).map((t) => ({ id: t.id, ...planned(t), state: t.state, attempts: t.attempt, agent: t.agentId ? store.agentName(t.agentId) : null, error: t.error, result: t.artifactId, replaced: !!t.replacedBy })) };
    }],
    ['GET', new RegExp(`^/api/v1/missions/${id}/tasks/${id}$`), (c) => {
      const m = mission(c);
      const t = store.tasks(m.id).find((x) => x.id === c.params[1]);
      if (!t) throw new HiveError('not_found', 'This task does not exist in this mission.');
      return {
        id: t.id, ...planned(t), description: t.description, expected: t.expected, state: t.state, error: t.error, result: t.artifactId,
        attempts: db.all('SELECT attempt, state, error, started_at, finished_at FROM attempts WHERE task_id = ? ORDER BY attempt', t.id).map((a) => ({ attempt: a.attempt, state: a.state, error: a.error, seconds: a.finished_at ? Math.round((a.finished_at - a.started_at) / 100) / 10 : null })),
        checks: store.verifications(m.id).filter((v) => v.taskId === t.id).map((v) => ({ check: v.check, by: v.method, verdict: v.verdict, detail: v.detail })),
      };
    }],
    ['GET', new RegExp(`^/api/v1/missions/${id}/agents$`), (c) => {
      const m = mission(c);
      return { agents: db.all('SELECT a.id, a.name, a.role, count(*) AS n, sum(x.state = \'succeeded\') AS good FROM attempts x JOIN tasks t ON t.id = x.task_id JOIN agents a ON a.id = x.agent_id WHERE t.mission_id = ? GROUP BY a.id ORDER BY a.idx', m.id).map((a) => ({ id: a.id, name: a.name, role: a.role, attempts: a.n, succeeded: a.good })) };
    }],
    ['GET', new RegExp(`^/api/v1/missions/${id}/artifacts$`), (c) => { const m = mission(c); return { artifacts: store.artifacts(m.id).map((a) => ({ id: a.id, name: a.name, kind: a.kind, media_type: a.mediaType, bytes: a.bytes, sha256: a.sha256, version: a.version })) }; }],
    ['GET', new RegExp(`^/api/v1/missions/${id}/artifacts/${id}$`), (c) => {
      const m = mission(c);
      const text = store.content(m.id, c.params[1]!).text;
      const from = Math.max(0, Number(c.query.get('from')) || 0);
      const part = text.slice(from, from + 100_000);
      return { id: c.params[1], text: part, length: text.length, from, more: from + part.length < text.length };
    }],
    ['GET', new RegExp(`^/api/v1/missions/${id}/checks$`), (c) => {
      const m = mission(c);
      const titles = new Map(store.tasks(m.id).map((t) => [t.id, t]));
      return { outcome: m.outcome, outcome_means: m.outcome ? OUTCOME[m.outcome] : null, checks: store.verifications(m.id).filter((v) => v.method !== 'structure' && !titles.get(v.taskId)?.replacedBy).map((v) => ({ task: titles.get(v.taskId)?.title ?? '', check: v.check, by: v.method === 'objective' ? 'code' : v.method === 'model' ? 'a model, which is an opinion' : 'the script of the simulation', verdict: v.verdict, detail: v.detail })) };
    }],
    ['POST', new RegExp(`^/api/v1/missions/${id}/start$`), async (c) => {
      const m = mission(c);
      const b = await c.body<{ plan_hash: string; permissions?: PermissionScope[] }>('start');
      return view(c.caller.who === 'owner' ? engine.start(m.id, b.plan_hash, b.permissions ?? []) : engine.requestStart(m.id, b.plan_hash));
    }],
    ['POST', new RegExp(`^/api/v1/missions/${id}/pause$`), (c) => view(engine.pause(mission(c).id, c.caller.who === 'program' ? `Paused by ${c.caller.client ?? 'a program'}.` : null))],
    ['POST', new RegExp(`^/api/v1/missions/${id}/resume$`), (c) => {
      const m = mission(c);
      // What the owner or a limit has stopped, only the owner sets going again.
      if (c.caller.who === 'program' && !/^Paused by /.test(m.error ?? '')) throw new HiveError('forbidden', 'The owner or a limit has paused this mission. Only the owner can resume it.');
      return view(engine.resume(m.id));
    }],
    ['POST', new RegExp(`^/api/v1/missions/${id}/cancel$`), (c) => view(engine.cancel(mission(c).id))],
    ['GET', new RegExp(`^/api/v1/missions/${id}/export$`), (c) => {
      const m = mission(c);
      const format = c.query.get('format') ?? 'md';
      if (format !== 'patch') return o.exportMission(m.id, format);
      return patchOf(engine, m.id);
    }],
  ];
}

/** The chosen change of a coding mission, ready for "git apply". */
export function patchOf(engine: Engine, missionId: string): { name: string; mediaType: string; text: string } {
  const pick = engine.store.tasks(missionId).findLast((t) => t.tool?.name === 'pick_change' && t.artifactId);
  const chosen = pick ? parseProposal(engine.store.content(missionId, pick.artifactId!).text) : null;
  if (!chosen) throw new HiveError('not_found', 'This mission has no change to export.');
  return { name: `hive-${missionId.slice(4, 12)}.patch`, mediaType: 'text/x-diff', text: chosen.patch };
}

export const OUTCOME: Record<NonNullable<Mission['outcome']>, string> = {
  verified: 'Code computed the result a second time, or checked it against the rules.', tested: 'The change fits the project, and the owner\'s test command passed with it. That shows only what the tests cover.',
  evidence_checked: 'Code found every quote in the source. The conclusions come from a model.', reviewed: 'A model looked at it. That is an opinion, not proof.',
  unverified: 'Nothing was checked beyond the form of the result.', disputed: 'At least one check did not pass.', simulated: 'A script played this. No model ran and nothing here is real.',
};

const clean = (s: unknown, max: number): string | null => (typeof s === 'string' ? decoded(s).replace(/[^\p{L}\p{N} ._()/-]/gu, '').trim().slice(0, max) || null : null);

const decoded = (s: string): string => { try { return decodeURI(s); } catch { return s; } };

/** Reads who asks from the headers. Only the key gives rights. The rest is information, so it can only take rights away. */
export function readCaller(engine: Engine, who: Caller['who'], headers: Record<string, string | string[] | undefined>): Caller {
  const above = String(headers['x-hive-processes'] ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 1).slice(0, 64);
  const told = /^(msn_[a-f0-9]{16}):\d+$/.exec(String(headers['x-hive-lineage'] ?? ''))?.[1] ?? null;
  const parent = engine.missionOfProcess(above) ?? told;
  // Whatever runs inside a mission is a program, even if it found the key of the owner.
  return { who: parent ? 'program' : who, via: headers['x-hive-via'] === 'mcp' ? 'mcp' : 'cli', client: clean(headers['x-hive-client'], 60), parent };
}
export const isHarness = (v: string): v is HarnessId => (HARNESS_IDS as readonly string[]).includes(v);
export const MAX_CREW = Math.min(3, LIMITS.harnessRuns);
