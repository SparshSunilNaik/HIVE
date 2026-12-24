import { useEffect, useReducer } from 'preact/hooks';
import type { Agent, CustomRole, HiveEvent, Mission, MissionDetail, Runtime, Settings, Snapshot } from '../src/shared/contracts.ts';
import { ApiError, get, post, stream } from './api.ts';
import { apply, forget, worldFrom, type World } from './state.ts';

export type Status = 'connecting' | 'live' | 'offline' | 'locked';
export interface Toast { id: number; text: string; tone: 'info' | 'good' | 'bad' }

/** Everything the page knows. It changes only through the snapshot, the event stream and the calls below. */
export const store = {
  status: 'connecting' as Status,
  version: '',
  world: { agents: new Map(), tasks: new Map(), missions: new Map(), work: new Map() } as World,
  runtime: null as Runtime | null,
  settings: null as Settings | null,
  roles: [] as CustomRole[],
  seq: 0,
  /** Newest last. */
  recent: [] as HiveEvent[],
  /** Characters a model has written for a running task. */
  written: new Map<string, number>(),
  toasts: [] as Toast[],
  revision: 0,
};

const views = new Set<() => void>();
const watchers = new Set<(events: HiveEvent[] | null) => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
export function changed(): void {
  // Many events can arrive at once. The page renders a few times a second at most.
  timer ??= setTimeout(() => { timer = null; store.revision++; for (const f of views) f(); }, 60);
}
export function useStore(): typeof store {
  const [, force] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { views.add(force as () => void); return () => { views.delete(force as () => void); }; }, []);
  return store;
}
/** Receives new events, or null after everything was loaded again. */
export function watch(f: (events: HiveEvent[] | null) => void): () => void { watchers.add(f); return () => { watchers.delete(f); }; }

let toastId = 0;
export function toast(text: string, tone: Toast['tone'] = 'info'): void {
  const id = ++toastId;
  store.toasts = [...store.toasts.slice(-3), { id, text, tone }];
  changed();
  setTimeout(() => dismiss(id), tone === 'bad' ? 9000 : 4500);
}
export function dismiss(id: number): void { store.toasts = store.toasts.filter((t) => t.id !== id); changed(); }

/** Runs an action and shows its failure in plain words. */
export async function attempt<T>(work: () => Promise<T>, done?: string): Promise<T | null> {
  try { const value = await work(); if (done) toast(done, 'good'); return value; }
  catch (e) { toast(e instanceof Error ? e.message : String(e), 'bad'); return null; }
}

let loading: Promise<void> | null = null;
let missed: HiveEvent[] = [];
export function reload(): Promise<void> {
  loading ??= (async () => {
    try {
      const s = await get<Snapshot>('/snapshot');
      store.version = s.version; store.world = worldFrom(s); store.runtime = s.runtime; store.settings = s.settings; store.roles = s.roles; store.seq = s.seq;
      loading = null;
      const later = missed.filter((e) => e.seq > s.seq);
      missed = [];
      for (const w of watchers) w(null);
      if (later.length) take(later);
      changed();
    } catch (e) { loading = null; missed = []; throw e; }
  })();
  return loading;
}

const RELOAD = new Set(['colony.resized', 'role.created', 'role.removed']);

function take(events: HiveEvent[]): void {
  if (loading) { missed.push(...events); return; }
  const fresh = events.filter((e) => e.seq > store.seq);
  if (!fresh.length) return;
  let again = false;
  for (const e of fresh) {
    store.seq = e.seq;
    if (e.type === 'mission.created' && !e.data.experiment && !store.world.missions.has(e.missionId!)) void loadMission(e.missionId!);
    apply(store.world, e);
    if (e.taskId && /^task\.(succeeded|failed|retry|cancelled|interrupted)$/.test(e.type)) store.written.delete(e.taskId);
    if (e.type === 'mission.started') forget(store.world);
    if (RELOAD.has(e.type)) again = true;
    // Another tab may have changed them. Nobody in the colony has to move for that.
    if (e.type === 'settings.changed') void get<Snapshot>('/snapshot').then((s) => { store.settings = s.settings; changed(); }).catch(() => {});
  }
  store.recent = [...store.recent, ...fresh].slice(-60);
  if (again) { void reload().catch(() => {}); return; }
  for (const w of watchers) w(fresh);
  changed();
}

export function setMission(m: Mission): void { store.world.missions.set(m.id, m); changed(); }
export async function loadMission(id: string): Promise<MissionDetail> {
  const d = await get<MissionDetail>(`/missions/${id}`);
  store.world.missions.set(id, d.mission);
  changed();
  return d;
}

/** Keeps the page connected. A lost connection is shown, and everything is loaded again afterwards. */
export async function connect(): Promise<void> {
  let wait = 500;
  for (;;) {
    try {
      await reload();
      store.status = 'live';
      wait = 500;
      changed();
      await stream(store.seq, (p) => {
        if (p.runtime) store.runtime = p.runtime;
        if (p.pulse) store.written.set(p.pulse.taskId, p.pulse.chars);
        if (p.events?.length) take(p.events); else changed();
      }, new AbortController().signal);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { store.status = 'locked'; changed(); return; }
    }
    store.status = 'offline';
    changed();
    await new Promise((r) => setTimeout(r, wait));
    wait = Math.min(wait * 1.6, 5000);
  }
}

// ── Shortcuts used by several views ──────────────────────────────────────

export const missions = (): Mission[] => [...store.world.missions.values()].sort((a, b) => b.createdAt - a.createdAt);
/** The mission the colony shows first: a running one, else one that needs attention, else the latest. */
export function currentMission(): Mission | null {
  const all = missions();
  const rank = (m: Mission) => ({ running: 0, planning: 1, paused: 2, planned: 3 } as Record<string, number>)[m.state] ?? 9;
  const open = all.filter((m) => rank(m) < 9).sort((a, b) => rank(a) - rank(b));
  return open[0] ?? all.filter((m) => m.finishedAt).sort((a, b) => b.finishedAt! - a.finishedAt!)[0] ?? null;
}
export const agentName = (id: string | null | undefined): string => (id && store.world.agents.get(id)?.name) || 'An agent';

export async function saveSettings(patch: Partial<Settings> & Record<string, unknown>, done?: string): Promise<boolean> {
  const { api } = await import('./api.ts');
  const next = await attempt(() => api<Settings>('PUT', '/settings', patch), done);
  if (next) { store.settings = next; changed(); }
  return !!next;
}

export async function startDemo(template = 'demo-festival'): Promise<Mission | null> {
  return attempt(async () => {
    const t = (await get<any[]>('/templates')).find((v) => v.id === template);
    const m = await post<Mission>('/missions', { template, objective: t.objective });
    const started = await post<Mission>(`/missions/${m.id}/start`, { planHash: m.planHash, scopes: m.requiredScopes });
    setMission(started);
    return started;
  });
}
export const agentsOf = (missionId: string): Set<string> => new Set([...store.world.tasks.values()].filter((t) => t.missionId === missionId && t.agentId).map((t) => t.agentId!));
export type { Agent };
