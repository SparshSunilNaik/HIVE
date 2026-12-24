import { randomInt } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  DEFAULT_SETTINGS, HARNESS_IDS, LIMITS, isTerminalMission,
  type Agent, type Budget, type CheckSpec, type CreateMission, type CustomRole, type ExecutorKind, type HarnessId, type HarnessStatus, type MessageType, type Mission, type MissionDetail,
  type MissionInput, type MissionMode, type Outcome, type PermissionScope, type RoleId, type Runtime, type Settings, type StrategyId, type Task, type TaskSpec, type Verdict,
} from '../shared/contracts.ts';
import { agentName } from '../shared/names.ts';
import { hash32 } from '../shared/random.ts';
import { ROLES, ROLE_IDS, rolePopulation } from '../shared/roles.ts';
import { guardAvailable } from '../harness/guard.ts';
import { endFamily, startedAt } from '../harness/process.ts';
import { HARNESSES, findProgram, inspect } from '../harness/registry.ts';
import { findCommand, runHarness, tryPatch } from '../harness/run.ts';
import { closeJob, words } from '../harness/workspace.ts';
import { fixture } from '../providers/fixture.ts';
import { ollama } from '../providers/ollama.ts';
import { openai } from '../providers/openai.ts';
import { abortReason } from '../providers/http.ts';
import { estimateTokens, type GenerateRequest, type GenerateResult, type Provider } from '../providers/types.ts';
import { checkWorkspace } from '../tools/files.ts';
import { ToolPool } from '../tools/pool.ts';
import { TOOLS, type ToolContext } from '../tools/registry.ts';
import { runChecks, type CheckRecord, type Produced } from './check.ts';
import { Db } from './db.ts';
import { countingChecks, deliverable } from './deliverable.ts';
import { festival, rush } from './demo.ts';
import { HiveError, asHiveError, redact, type TokenUse } from './errors.ts';
import { Governor, effectiveLimits } from './governor.ts';
import { isRemote, layers, planHash, requiredScopes, taskScopes, validatePlan } from './graph.ts';
import { parseProposal, type Proposal, type TrialRecord } from './patches.ts';
import { assignTools, buildPlan, needsModelPlan, suggestStrategy, type ModelPlan, type Plan, type PlanRequest } from './plans.ts';
import { buildPrompt, type ContextPart } from './prompt.ts';
import { OUTPUT_SCHEMAS, toJsonSchema, validate } from './schema.ts';
import { EMPTY_USAGE, Store, newId, toAgent, toTask } from './store.ts';
import { TEMPLATES } from './templates.ts';

interface Running {
  taskId: string; missionId: string; agentId: string; lease: string; kind: ExecutorKind; controller: AbortController;
  lastBeat: number; stallMs: number;
  /** The attempt was stopped from outside and does not count against the task. */
  interrupted: boolean;
  /** Reserved for a model call until its true use is known. */
  tokens: number;
  harness: HarnessId | null;
  /** It keeps the local model server busy. */
  usesModel: boolean;
  /** The external program, once it runs. */
  pid: number | null;
}
/** What a listener hears while a task works: how much text there is, and what an external tool does. */
export interface Pulse { taskId: string; missionId: string; chars: number; note?: string }
/** Where a request came from. The network layer fills this in, never the caller. */
export interface Origin { origin: 'cli' | 'mcp'; client: string | null; parent: string | null }
interface Resident { agent: Agent; busy: boolean; lastUsed: number }
interface Outcome1 { produced: Produced; model: string | null; tokens: { prompt: number; completion: number } | null; info?: object }

export interface EngineOptions {
  /** Replaces the configured provider, for tests. */
  provider?: Provider;
  dataDir?: string;
  modelStallMs?: number;
  simStallMs?: number;
  /** First wait before another attempt. Doubles each time. */
  retryBaseMs?: number;
  /** Replaces the local model server that external tools use, for tests. */
  toolServer?: { url: string; model: string };
}

const MAX_ARTIFACT = 1_000_000;
const REVISION = '~2';

/**
 * Runs missions. Delivery guarantee: a task may be started more than once (after a crash, a stall or a rejected
 * result), but its result is stored at most once, because every write is conditional on the lease of the attempt.
 */
export class Engine {
  readonly store: Store;
  readonly db: Db;
  readonly governor = new Governor();
  readonly pool = new ToolPool();
  settings: Settings;
  halted = false;
  private readonly options: EngineOptions;
  private residents = new Map<string, Resident>();
  private customRoles = new Map<string, CustomRole>();
  private recruited = new Map<string, Set<string>>();
  private running = new Map<string, Running>();
  private planning = new Map<string, AbortController>();
  private served = new Map<string, number>();
  private clock = 0;
  private timers = new Map<string, NodeJS.Timeout>();
  private watchdog: NodeJS.Timeout | null = null;
  private waiters = new Map<string, { resolve: (m: Mission) => void; orPaused: boolean }[]>();
  private pulses = new Set<(p: Pulse) => void>();
  private statuses = new Map<HarnessId, HarnessStatus>();
  /** Settles when programs and folders that a crash left behind are gone. */
  readonly swept: Promise<void>;
  private simHold = new Map<string, number>();
  private hold: string | null = null;
  private outsideHold: string | null = null;
  private pumping = false;
  private pumpAgain = false;
  private stopping = false;
  private providerCache: { key: string; provider: Provider } | null = null;
  /** Highest number of model calls seen at the same moment. Evidence that the limit holds. */
  peak = { model: 0, workers: 0, tools: 0, harness: 0 };

  constructor(db: Db, options: EngineOptions = {}) {
    this.db = db;
    this.store = new Store(db);
    this.options = options;
    this.settings = this.readSettings();
    this.halted = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'halted'")?.value === 'true';
    this.populate(this.settings.colonySize);
    this.swept = this.sweep();
    this.recover();
  }

  // ── Settings and colony ────────────────────────────────────────────────

  private readSettings(): Settings {
    const saved = this.db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'settings'");
    const s = saved ? (JSON.parse(saved.value) as Partial<Settings>) : {};
    return { ...DEFAULT_SETTINGS, ...s, budget: { ...DEFAULT_SETTINGS.budget, ...s.budget }, appearance: { ...DEFAULT_SETTINGS.appearance, ...s.appearance },
      harnesses: Object.fromEntries(HARNESS_IDS.map((id) => [id, { ...DEFAULT_SETTINGS.harnesses[id], ...s.harnesses?.[id] }])) as Settings['harnesses'] };
  }

  saveSettings(next: Settings): Settings {
    if (next.provider !== 'fixture' && isRemote(next) && !next.allowRemote && (next.provider === 'ollama' || next.openaiUrl)) {
      throw new HiveError('forbidden', 'This model server is not on this computer. Turn on "Allow remote model servers" first.');
    }
    for (const id of HARNESS_IDS) {
      const h = next.harnesses[id];
      if (h.path) findProgram(HARNESSES[id].command, h.path);
      if (h.path !== this.settings.harnesses[id].path) this.statuses.delete(id);
      if (h.enabled && HARNESSES[id].confinement === 'guard' && !guardAvailable()) throw new HiveError('invalid_input', `${HARNESSES[id].label} has no limits of its own, and the sandbox that HIVE needs for it exists only on macOS.`);
    }
    for (const w of next.workspaces) checkWorkspace(w, this.options.dataDir ?? '/nonexistent');
    if (next.colonySize !== this.settings.colonySize) this.populate(next.colonySize);
    this.db.tx(() => {
      this.db.run("INSERT INTO settings (key, value) VALUES ('settings', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", JSON.stringify(next));
      const changed = Object.keys(next).filter((k) => JSON.stringify(next[k as keyof Settings]) !== JSON.stringify(this.settings[k as keyof Settings]));
      if (changed.length) this.db.event('settings.changed', {}, { changed });
    });
    this.settings = next;
    this.pump();
    return next;
  }

  private populate(size: number): void {
    if (size < 10 || size > LIMITS.agents) throw new HiveError('invalid_input', `A colony has 10 to ${LIMITS.agents} agents.`);
    const wanted = rolePopulation(size);
    const rows = this.db.all('SELECT * FROM agents ORDER BY idx');
    const byRole = new Map<RoleId, typeof rows>(ROLE_IDS.map((r) => [r, []]));
    for (const row of rows) byRole.get(row.role)!.push(row);
    let next = rows.length;
    const before = rows.filter((r) => r.active).length;
    this.db.tx(() => {
      for (const role of ROLE_IDS) {
        // Specialists stay when the colony shrinks. The owner made them on purpose.
        const have = byRole.get(role)!.sort((a, b) => Number(!!(b.active && b.custom_role)) - Number(!!(a.active && a.custom_role)) || a.idx - b.idx);
        have.forEach((row, i) => {
          const active = i < wanted[role] ? 1 : 0;
          if (!active && this.residents.get(row.id)?.busy) throw new HiveError('invalid_state', 'Some agents that would leave are working. Try again when the mission has finished.');
          if (active !== row.active) this.db.run('UPDATE agents SET active = ? WHERE id = ?', active, row.id);
        });
        for (let i = have.length; i < wanted[role]; i++, next++) {
          this.db.run('INSERT INTO agents (id, idx, name, role, seed) VALUES (?, ?, ?, ?, ?)', newId('agt'), next, agentName(next), role, hash32(`hive-${next}`));
        }
      }
      if (before !== size) this.db.event('colony.resized', {}, { from: before, to: size });
    });
    this.loadAgents();
  }

  private loadAgents(): void {
    const old = this.residents;
    this.residents = new Map(this.store.agents().map((agent) => [agent.id, { agent, busy: old.get(agent.id)?.busy ?? false, lastUsed: old.get(agent.id)?.lastUsed ?? 0 }]));
    this.customRoles = new Map(this.store.roles().map((r) => [r.id, r]));
  }

  renameAgent(id: string, name: string): Agent {
    const clean = name.trim().replace(/\s+/g, ' ');
    if (!/^[\p{L}\p{N}][\p{L}\p{N} .'-]{0,31}$/u.test(clean)) throw new HiveError('invalid_input', 'A name has 1 to 32 letters, digits, spaces, dots, hyphens or apostrophes.');
    this.db.tx(() => {
      if (!this.db.run('UPDATE agents SET name = ? WHERE id = ? AND active = 1', clean, id)) throw new HiveError('not_found', 'This agent does not live here.');
      this.db.event('agent.renamed', { agent: id }, { name: clean });
    });
    this.loadAgents();
    return this.residents.get(id)!.agent;
  }

  addRole(role: Omit<CustomRole, 'id'>, agents: number): CustomRole {
    if (ROLES[role.base].model === 'never') throw new HiveError('invalid_input', `${ROLES[role.base].plural} run ordinary code, so instructions would have no effect. Choose another base role.`);
    const id = newId('role');
    this.db.tx(() => {
      if (this.db.get('SELECT 1 FROM custom_roles WHERE name = ?', role.name)) throw new HiveError('conflict', 'A role with this name exists already.');
      this.db.run('INSERT INTO custom_roles VALUES (?, ?, ?, ?, ?)', id, role.name, role.base, role.instructions, role.model);
      // Specialists come from the existing residents. At least one agent keeps the ordinary role.
      const free = this.db.all('SELECT id FROM agents WHERE active = 1 AND role = ? AND custom_role IS NULL ORDER BY idx DESC', role.base);
      if (free.length <= agents) throw new HiveError('limit_exceeded', `Only ${Math.max(0, free.length - 1)} ${ROLES[role.base].plural.toLowerCase()} are free to specialise. Enlarge the colony first.`);
      for (const a of free.slice(0, agents)) this.db.run('UPDATE agents SET custom_role = ? WHERE id = ?', id, a.id);
      this.db.event('role.created', {}, { id, name: role.name, base: role.base, agents });
    });
    this.loadAgents();
    return this.customRoles.get(id)!;
  }

  removeRole(id: string): void {
    this.db.tx(() => {
      if (!this.db.run('DELETE FROM custom_roles WHERE id = ?', id)) throw new HiveError('not_found', 'This role does not exist.');
      this.db.event('role.removed', {}, { id });
    });
    this.loadAgents();
  }

  // ── Models ─────────────────────────────────────────────────────────────

  provider(): Provider {
    if (this.options.provider) return this.options.provider;
    const s = this.settings;
    const key = `${s.provider}|${s.ollamaUrl}|${s.openaiUrl}`;
    if (this.providerCache?.key !== key) {
      this.providerCache = { key, provider: s.provider === 'fixture' ? fixture() : s.provider === 'openai' ? openai(s.openaiUrl) : ollama(s.ollamaUrl) };
    }
    return this.providerCache.provider;
  }

  private async pickModel(): Promise<string> {
    const health = await this.provider().health();
    if (!health.ok) throw new HiveError('provider_unavailable', health.detail);
    const chat = health.models.filter((m) => m.chat);
    const wanted = this.settings.defaultModel;
    if (wanted) {
      if (!health.models.some((m) => m.name === wanted)) throw new HiveError('model_missing', `The model "${wanted}" is not installed. Choose another one in Settings.`);
      return wanted;
    }
    if (!chat.length) throw new HiveError('model_missing', 'No chat model is installed. HIVE never downloads one by itself. Install one, for example with "ollama pull qwen3:4b".');
    return chat[0]!.name;
  }

  // ── External tools ─────────────────────────────────────────────────────

  /** What HIVE knows about the coding tools on this computer. Looks again when asked to, or the first time. */
  async harnesses(ids: readonly HarnessId[] = HARNESS_IDS, again = false): Promise<HarnessStatus[]> {
    return Promise.all(ids.map(async (id) => {
      const known = this.statuses.get(id);
      if (known && !again) return known;
      const status = await inspect(id, this.settings.harnesses[id].path);
      this.statuses.set(id, status);
      return status;
    }));
  }

  /** The model server of HIVE, when external tools can use it. */
  private toolServer(): { url: string } {
    const s = this.settings;
    if (this.options.toolServer) return { url: this.options.toolServer.url };
    if (s.provider === 'fixture') throw new HiveError('provider_unavailable', 'External tools need a real model server. Choose one in Settings, or let the tool use its own account.');
    if (isRemote(s)) throw new HiveError('forbidden', 'External tools use only a model server on this computer. Choose one in Settings, or let the tool use its own account.');
    return { url: (s.provider === 'ollama' ? s.ollamaUrl : s.openaiUrl).replace(/\/+$/, '').replace(/\/v1$/, '') };
  }

  /** Fixes which model each external tool of a plan will use, so that the owner reviews exactly that. */
  private async equip(tasks: TaskSpec[]): Promise<{ tasks: TaskSpec[]; harnesses: Mission['harnesses'] }> {
    const harnesses: Mission['harnesses'] = {};
    for (const id of new Set(tasks.flatMap((t) => t.harness?.id ?? []))) {
      const s = this.settings.harnesses[id];
      const { label, command, confinement } = HARNESSES[id];
      if (!s.enabled) throw new HiveError('forbidden', `${label} is not turned on. Turn it on in Settings, under "Coding tools".`);
      if (!findProgram(command, s.path)) throw new HiveError('invalid_input', `${label} is not installed, or HIVE cannot find it. Look at Settings, under "Coding tools".`);
      if (confinement === 'guard' && !guardAvailable()) throw new HiveError('forbidden', `${label} runs only inside the macOS sandbox.`);
      if (s.source === 'local') this.toolServer();
      harnesses[id] = { source: s.source, model: s.source === 'local' ? s.model || this.options.toolServer?.model || await this.pickModel() : s.model };
    }
    return { harnesses, tasks: tasks.map((t) => (t.harness ? { ...t, timeoutMs: Math.min(30, this.settings.harnesses[t.harness.id].timeoutMinutes) * 60_000 } : t)) };
  }

  // ── Missions ───────────────────────────────────────────────────────────

  /** Shows what a mission would do, without storing or starting anything. The plan is null when a model has to draft it first. */
  async preview(request: CreateMission): Promise<{ title: string; strategy: StrategyId; mode: MissionMode; note: string; tasks: TaskSpec[] | null; scopes: PermissionScope[]; harnesses: Mission['harnesses']; budget: Budget }> {
    const p = await this.prepare(request);
    if (!p.drafted) return { title: p.title, strategy: p.strategy, mode: p.mode, note: 'A model on this computer drafts the plan after the mission is created. Nothing else runs until the plan has been approved.', tasks: null, scopes: [], harnesses: {}, budget: p.budget };
    validatePlan(p.drafted.tasks, p.budget.maxTasks, new Set(p.plan.inputs.map((i) => i.name)));
    return { title: p.title, strategy: p.drafted.strategy, mode: p.drafted.mode, note: p.drafted.note, tasks: p.drafted.tasks, scopes: requiredScopes(p.drafted.tasks, this.settings), harnesses: p.harnesses, budget: p.budget };
  }

  async create(request: CreateMission, from: Origin | null = null): Promise<Mission> {
    const parent = from?.parent ? this.store.mission(from.parent) : null;
    if (parent) this.mayDelegate(parent, request.objective);
    const p = await this.prepare(request);
    const { plan, title, budget, drafted } = p;
    if (!drafted) {
      const model = await this.pickModel();
      const mission = this.insert({ title, request: plan, budget, model, state: 'planning', strategy: p.strategy, mode: p.mode, from, parent, options: { remoteDraft: request.allowRemoteDraft === true, roleTools: plan.roleTools } });
      this.pump();
      return mission;
    }
    const model = drafted.tasks.some((t) => t.executor === 'model') ? await this.pickModel() : null;
    return this.db.tx(() => {
      const mission = this.insert({ title, request: plan, budget, model, state: 'planned', strategy: drafted.strategy, mode: drafted.mode, from, parent, options: { harnesses: p.harnesses, ...(plan.template === 'demo-rush' ? { pressure: { after: 45, ms: 4000 } } : {}) } });
      this.attachPlan(mission.id, drafted, plan);
      return this.store.mission(mission.id);
    });
  }

  /** Checks a request and works out its plan. Stores nothing. */
  private async prepare(request: CreateMission): Promise<{ plan: PlanRequest; title: string; budget: Budget; strategy: StrategyId; mode: MissionMode; drafted: Plan | null; harnesses: Mission['harnesses'] }> {
    const template = request.template ? TEMPLATES.find((t) => t.id === request.template) : undefined;
    if (request.template && !template) throw new HiveError('invalid_input', 'This template does not exist.');
    const inputs = request.inputs ?? [];
    if (new Set(inputs.map((i) => i.name)).size !== inputs.length) throw new HiveError('invalid_input', 'Two inputs have the same name.');
    if (inputs.reduce((s, i) => s + Buffer.byteLength(i.text), 0) > LIMITS.inputBytes) throw new HiveError('limit_exceeded', 'The inputs are larger than 2 MB in total.');
    const suggested = request.strategy ?? (template ? template.strategy : suggestStrategy(request.objective, inputs));
    // A drafted plan needs a model before the owner has seen any plan. Text leaves this computer only with an explicit yes.
    const remoteDraft = isRemote(this.settings) && !request.allowRemoteDraft;
    const strategy = remoteDraft && !request.strategy && !template && suggested === 'planner_executor_verifier' ? 'pipeline' : suggested;
    const mode = template?.demo ? 'simulation' : request.mode ?? template?.mode ?? 'live';
    const plan: PlanRequest = {
      objective: request.objective.trim(), constraints: request.constraints ?? [], acceptance: request.acceptance ?? [], inputs, strategy, mode,
      template: request.template ?? null, seed: request.seed ?? randomInt(2 ** 31), gateFinal: request.gateFinal ?? false,
      workspace: request.workspace ? checkWorkspace(request.workspace, this.options.dataDir ?? '/nonexistent') : null,
      crew: request.crew ?? [], reviewer: request.reviewer ?? null, testCommand: request.testCommand?.trim() ? words(request.testCommand) : null, roleTools: request.roleTools ?? {},
    };
    if (plan.testCommand) {
      if (!guardAvailable()) throw new HiveError('invalid_input', 'HIVE runs a test command only inside the macOS sandbox, which this computer does not have. Leave the command empty and test the patch yourself.');
      if (plan.workspace) findCommand(plan.testCommand, plan.workspace);
    }
    const budget = clampBudget({ ...this.settings.budget, ...(template?.id === 'demo-rush' ? { maxTasks: 200, maxRetries: 60, maxAgents: LIMITS.agents } : {}), ...request.budget });
    const title = request.title?.trim() || (template && request.objective.trim() === template.objective ? template.title : firstWords(request.objective));

    if (needsModelPlan(plan)) {
      if (remoteDraft) throw new HiveError('forbidden', REMOTE_DRAFT);
      return { plan, title, budget, strategy, mode, drafted: null, harnesses: {} };
    }
    const drafted: Plan = template?.demo
      ? { strategy: template.strategy, mode: 'simulation', tasks: template.id === 'demo-rush' ? rush(plan.seed) : festival(), note: 'A scripted demonstration. No model runs. Everything you see still goes through the real scheduler.' }
      : buildPlan(plan);
    const equipped = await this.equip(assignTools(drafted.tasks, plan.roleTools ?? {}));
    drafted.tasks = equipped.tasks;
    const calls = drafted.tasks.filter((t) => t.executor === 'model').length;
    // Long documents need many readers. Better to say so now than to stop halfway.
    if (plan.inputs.length && calls > budget.maxModelCalls && ['map_reduce', 'hierarchical'].includes(drafted.strategy)) {
      throw new HiveError('invalid_plan', `Reading all of this takes ${drafted.tasks.length} tasks and at least ${calls} model calls, but the budget allows ${budget.maxTasks} tasks and ${budget.maxModelCalls} calls. Raise the budget, or use fewer or shorter documents.`);
    }
    return { plan, title, budget, strategy: drafted.strategy, mode: drafted.mode, drafted, harnesses: equipped.harnesses };
  }

  /** A tool inside a mission may ask HIVE for help, but not without end. */
  private mayDelegate(parent: Mission, objective: string): void {
    if (isTerminalMission(parent.state)) throw new HiveError('invalid_state', 'The mission that asks for this has already ended.');
    if (parent.depth >= LIMITS.depth) throw new HiveError('limit_exceeded', 'This request comes from a mission that another mission started. HIVE stops here, so that tools cannot start each other without end.');
    const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();
    if (same(parent.objective, objective)) throw new HiveError('conflict', 'The mission that asks for this already has the same objective. That would go round in a circle.');
    const n = this.db.get<{ n: number }>('SELECT count(*) AS n FROM missions WHERE parent_mission = ?', parent.id)!.n;
    if (n >= LIMITS.childMissions) throw new HiveError('limit_exceeded', `A mission may start at most ${LIMITS.childMissions} other missions.`);
  }

  /** A program asks for a start. The owner decides, unless the settings allow harmless missions. */
  requestStart(id: string, hash: string): Mission {
    const m = this.store.mission(id);
    if (m.state !== 'planned') throw new HiveError('invalid_state', `This mission is ${m.state}. Only a planned mission can start.`);
    if (hash !== m.planHash) throw new HiveError('conflict', 'The plan changed after you read it. Look at it again.');
    const harmless = !m.workspace && m.requiredScopes.every((s) => s === 'inputs.read' || s === 'compute' || s === 'model.local');
    if (harmless && this.settings.externalStart === 'safe') return this.start(id, hash, m.requiredScopes);
    if (!m.requestedAt) this.db.tx(() => {
      this.store.patchMission(id, { requested_at: Date.now() });
      this.db.event('mission.requested', { mission: id }, { origin: m.origin, client: m.client });
    });
    return this.store.mission(id);
  }

  /** The mission that an external program belongs to, found by the processes above it. */
  missionOfProcess(pids: number[]): string | null {
    for (const r of this.running.values()) if (r.pid && pids.includes(r.pid)) return r.missionId;
    return null;
  }

  /** Creates and starts a mission from a finished plan, for the laboratory and tests. Not reachable from the network. */
  launch(p: { title: string; objective: string; tasks: TaskSpec[]; mode: MissionMode; strategy: StrategyId; budget?: Partial<Budget>; inputs?: MissionInput[]; model?: string | null; experimentId?: string; seed?: number; workspace?: string | null; harnesses?: Mission['harnesses'] }): Mission {
    const request: PlanRequest = { objective: p.objective, constraints: [], acceptance: [], inputs: p.inputs ?? [], strategy: p.strategy, mode: p.mode, template: null, seed: p.seed ?? 1, gateFinal: false, workspace: p.workspace ?? null };
    const mission = this.db.tx(() => {
      const m = this.insert({ title: p.title, request, budget: clampBudget({ ...this.settings.budget, ...p.budget }), model: p.model ?? null, state: 'planned', strategy: p.strategy, mode: p.mode, experimentId: p.experimentId ?? null, options: { harnesses: p.harnesses ?? {} } });
      this.attachPlan(m.id, { strategy: p.strategy, mode: p.mode, tasks: p.tasks, note: '' }, request);
      return this.store.mission(m.id);
    });
    return this.start(mission.id, mission.planHash!, mission.requiredScopes);
  }

  private insert(p: { title: string; request: PlanRequest; budget: Budget; model: string | null; state: 'planning' | 'planned'; strategy: StrategyId; mode: MissionMode; options?: object; experimentId?: string | null; from?: Origin | null; parent?: Mission | null }): Mission {
    const id = newId('msn');
    const r = p.request;
    return this.db.tx(() => {
      this.db.run(`INSERT INTO missions (id, title, objective, constraints, acceptance, strategy, mode, template, state, budget, usage, required_scopes, granted_scopes, workspace, seed, model, experiment_id, options, created_at, origin, client, parent_mission, depth)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, p.title, r.objective, JSON.stringify(r.constraints), JSON.stringify(r.acceptance), p.strategy, p.mode, r.template, p.state, JSON.stringify(p.budget), JSON.stringify(EMPTY_USAGE),
      r.workspace, r.seed, p.model, p.experimentId ?? null, JSON.stringify({ ...p.options, gateFinal: r.gateFinal }), Date.now(), p.from?.origin ?? 'owner', p.from?.client ?? null, p.parent?.id ?? null, p.parent ? p.parent.depth + 1 : 0);
      this.db.event('mission.created', { mission: id }, { title: p.title, objective: r.objective.slice(0, 300), mode: p.mode, strategy: p.strategy, state: p.state, experiment: p.experimentId ?? null, ...(p.from ? { origin: p.from.origin, client: p.from.client } : {}), ...(p.parent ? { parent: p.parent.id } : {}) });
      for (const input of r.inputs) this.store.putArtifact({ missionId: id, taskId: null, agentId: null, name: `input/${input.name}`, kind: 'input', mediaType: input.mediaType, text: input.text, sources: [] });
      return this.store.mission(id);
    });
  }

  private attachPlan(id: string, plan: Plan, request: PlanRequest): void {
    const mission = this.store.mission(id);
    validatePlan(plan.tasks, mission.budget.maxTasks, new Set(request.inputs.map((i) => i.name)));
    const simulated = plan.mode === 'simulation' || (this.provider().id === 'fixture' && plan.tasks.some((t) => t.executor === 'model'));
    const scopes = requiredScopes(plan.tasks, this.settings);
    this.db.tx(() => {
      plan.tasks.forEach((spec, ord) => this.insertTask(id, spec, ord, 'pending', null));
      const ids = new Map(this.db.all('SELECT id, key FROM tasks WHERE mission_id = ?', id).map((r) => [r.key, r.id]));
      for (const t of plan.tasks) for (const d of t.dependsOn) this.db.run('INSERT INTO deps VALUES (?, ?)', ids.get(t.key)!, ids.get(d)!);
      this.store.patchMission(id, { state: 'planned', strategy: plan.strategy, mode: simulated ? 'simulation' : plan.mode, plan_note: plan.note, required_scopes: JSON.stringify(scopes), plan_hash: planHash(plan.tasks, scopes, mission.workspace, mission.harnesses) });
      this.db.event('mission.planned', { mission: id }, { note: plan.note, tasks: this.store.tasks(id).map(brief) });
    });
  }

  private insertTask(missionId: string, spec: TaskSpec, ord: number, state: string, feedback: string | null): string {
    const id = newId('tsk');
    this.db.run('INSERT INTO tasks (id, mission_id, key, ord, spec, priority, executor, role, state, feedback) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, missionId, spec.key, ord, JSON.stringify(spec), spec.priority, spec.executor, spec.role, state, feedback);
    return id;
  }

  /** Starts a reviewed plan. The hash proves which plan the owner saw, and the grants are the owner's, never a model's. */
  start(id: string, hash: string, granted: PermissionScope[]): Mission {
    this.db.tx(() => {
      const m = this.store.mission(id);
      if (m.state !== 'planned') throw new HiveError('invalid_state', `This mission is ${m.state}. Only a planned mission can start.`);
      if (hash !== m.planHash) throw new HiveError('conflict', 'The plan changed after you reviewed it. Look at it again before you start.');
      const missing = m.requiredScopes.filter((s) => !granted.includes(s));
      if (missing.length) throw new HiveError('forbidden', `This plan needs permissions that you did not give: ${missing.join(', ')}.`);
      if (this.halted) throw new HiveError('invalid_state', 'The emergency stop is on. Release it first.');
      const queued = this.queued();
      const size = this.db.get<{ n: number }>('SELECT count(*) AS n FROM tasks WHERE mission_id = ?', id)!.n;
      if (queued + size > this.settings.maxQueued) throw new HiveError('limit_exceeded', `The queue already holds ${queued} tasks. Wait until some have finished.`);
      const now = Date.now();
      this.store.patchMission(id, { state: 'running', granted_scopes: JSON.stringify(m.requiredScopes), started_at: now, requested_at: null });
      this.db.event('mission.started', { mission: id }, { scopes: m.requiredScopes });
      this.promote(id);
    });
    this.pump();
    return this.store.mission(id);
  }

  pause(id: string, reason: string | null = null): Mission {
    this.db.tx(() => {
      const row = this.store.missionRow(id);
      if (row.state !== 'running') throw new HiveError('invalid_state', `This mission is ${row.state}, so it cannot be paused.`);
      this.store.patchMission(id, { state: 'paused', error: reason });
      this.db.event('mission.paused', { mission: id }, { reason });
    });
    const paused = this.store.mission(id);
    const waiting = this.waiters.get(id) ?? [];
    this.waiters.set(id, waiting.filter((w) => !w.orPaused));
    for (const w of waiting) if (w.orPaused) w.resolve(paused);
    return paused;
  }

  resume(id: string): Mission {
    this.db.tx(() => {
      const m = this.store.mission(id);
      if (m.state !== 'paused') throw new HiveError('invalid_state', `This mission is ${m.state}, so it cannot be resumed.`);
      if (this.halted) throw new HiveError('invalid_state', 'The emergency stop is on. Release it first.');
      const toolNext = this.db.get("SELECT 1 FROM tasks WHERE mission_id = ? AND executor = 'harness' AND state IN ('ready', 'retry_wait') LIMIT 1", id);
      const modelNext = this.db.get("SELECT * FROM tasks WHERE mission_id = ? AND executor = 'model' AND state IN ('ready', 'retry_wait') ORDER BY priority DESC, ord LIMIT 1", id);
      const over = this.overBudget(m, modelNext ? 'model' : 'system') ?? (toolNext ? this.overBudget(m, 'harness') : null) ?? (modelNext ? tokensShort(m, this.foresee(modelNext)) : null);
      if (over) throw new HiveError('limit_exceeded', `${over} Raise the budget first.`);
      this.store.patchMission(id, { state: 'running', error: null });
      this.db.event('mission.resumed', { mission: id });
    });
    // Everything may have finished while the mission was paused.
    this.finishIfDone(id);
    this.pump();
    return this.store.mission(id);
  }

  cancel(id: string): Mission {
    this.db.tx(() => {
      const row = this.store.missionRow(id);
      if (isTerminalMission(row.state)) throw new HiveError('invalid_state', `This mission is already ${row.state}.`);
      const now = Date.now();
      this.stopClock(id);
      for (const t of this.db.all("SELECT id, agent_id FROM tasks WHERE mission_id = ? AND state NOT IN ('succeeded', 'failed', 'cancelled', 'blocked')", id)) {
        this.db.run("UPDATE tasks SET state = 'cancelled', lease = NULL, finished_at = ? WHERE id = ?", now, t.id);
        this.db.run("UPDATE attempts SET state = 'cancelled', finished_at = ? WHERE task_id = ? AND state = 'running'", now, t.id);
        this.db.event('task.cancelled', { mission: id, task: t.id, agent: this.running.get(t.id)?.agentId ?? null });
      }
      this.store.patchMission(id, { state: 'cancelled', finished_at: now, requested_at: null });
      this.db.event('mission.cancelled', { mission: id });
    });
    this.planning.get(id)?.abort(new HiveError('cancelled', 'The mission was cancelled.'));
    for (const r of this.running.values()) if (r.missionId === id) r.controller.abort(new HiveError('cancelled', 'The mission was cancelled.'));
    this.ended(id);
    // Work that this mission asked for has nobody left to use it.
    for (const child of this.db.all<{ id: string }>("SELECT id FROM missions WHERE parent_mission = ? AND state NOT IN ('completed', 'failed', 'cancelled')", id)) this.cancel(child.id);
    this.pump();
    return this.store.mission(id);
  }

  raiseBudget(id: string, budget: Partial<Budget>): Mission {
    this.db.tx(() => {
      const m = this.store.mission(id);
      if (isTerminalMission(m.state)) throw new HiveError('invalid_state', 'This mission has ended.');
      const next = clampBudget({ ...m.budget, ...budget });
      this.store.patchMission(id, { budget: JSON.stringify(next) });
      this.db.event('mission.budget', { mission: id }, { budget: next });
    });
    this.pump();
    return this.store.mission(id);
  }

  approve(missionId: string, taskId: string, ok: boolean): Task {
    this.db.tx(() => {
      const row = this.store.taskRow(taskId);
      if (row.mission_id !== missionId) throw new HiveError('not_found', 'This task does not exist in this mission.');
      if (row.state !== 'awaiting_approval') throw new HiveError('invalid_state', 'This task is not waiting for approval.');
      if (ok) {
        this.db.run("UPDATE tasks SET approved = 1, state = 'ready', ready_at = ? WHERE id = ?", Date.now(), taskId);
        this.db.event('task.approved', { mission: missionId, task: taskId });
      } else {
        this.db.event('task.rejected', { mission: missionId, task: taskId });
        this.failTask(row, new HiveError('forbidden', 'You declined this step.'), false);
      }
    });
    this.finishIfDone(missionId);
    this.pump();
    return toTask(this.store.taskRow(taskId));
  }

  remove(id: string): void {
    this.db.tx(() => {
      const m = this.store.mission(id);
      if (!isTerminalMission(m.state) && m.state !== 'planned') throw new HiveError('invalid_state', 'Cancel the mission before you delete it.');
      this.db.run('DELETE FROM missions WHERE id = ?', id);
      this.db.run('DELETE FROM events WHERE mission_id = ?', id);
      this.db.run('DELETE FROM blobs WHERE sha256 NOT IN (SELECT sha256 FROM artifacts)');
      this.db.event('mission.deleted', {}, { id, title: m.title });
    });
  }

  detail(id: string): MissionDetail {
    return { mission: this.store.mission(id), tasks: this.store.tasks(id), artifacts: this.store.artifacts(id), verifications: this.store.verifications(id) };
  }

  /** Resolves when the mission has ended, or also when it pauses, for callers that nobody would resume. */
  finished(id: string, orPaused = false): Promise<Mission> {
    const m = this.store.mission(id);
    if (isTerminalMission(m.state) || (orPaused && m.state === 'paused')) return Promise.resolve(m);
    return new Promise((resolve) => this.waiters.set(id, [...(this.waiters.get(id) ?? []), { resolve, orPaused }]));
  }

  /** Ends every mission of this engine. For the laboratory, whose engines live only as long as one measurement. */
  cancelAll(): void {
    for (const { id } of this.db.all("SELECT id FROM missions WHERE state NOT IN ('completed', 'failed', 'cancelled')")) this.cancel(id);
  }

  // ── Emergency stop, runtime state, shutdown ────────────────────────────

  emergencyStop(): void {
    this.halted = true;
    this.db.run("INSERT INTO settings (key, value) VALUES ('halted', 'true') ON CONFLICT (key) DO UPDATE SET value = 'true'");
    this.db.event('governor.emergency', {}, { running: this.running.size });
    const reason = 'Stopped by the emergency stop.';
    for (const r of this.running.values()) { r.interrupted = true; r.controller.abort(new HiveError('cancelled', reason)); }
    for (const c of this.planning.values()) c.abort(new HiveError('cancelled', reason));
    for (const { id } of this.db.all("SELECT id FROM missions WHERE state = 'running'")) this.pause(id, reason);
    this.pool.close();
    void this.unloadModels();
  }

  clearEmergency(): void {
    this.halted = false;
    this.db.run("DELETE FROM settings WHERE key = 'halted'");
    this.db.event('governor.cleared', {});
    this.pump();
  }

  runtime(): Runtime {
    const limits = effectiveLimits(this.settings);
    const kinds = [...this.running.values()].map((r) => r.kind);
    return {
      halted: this.halted, hold: this.hold, lowPower: this.settings.lowPower,
      activeWorkers: this.running.size, maxWorkers: limits.workers,
      activeModel: this.activeModel(), maxModel: limits.model, activeTools: kinds.filter((k) => k === 'tool').length, activeHarness: this.activeHarness(), maxHarness: this.settings.maxHarnessSlots,
      queued: this.queued(), agents: this.residents.size,
      measured: { loadPercent: this.governor.loadPercent, memoryPressure: this.governor.memoryPressure, rssBytes: process.memoryUsage.rss() },
    };
  }

  private queued(): number {
    return this.db.get<{ n: number }>("SELECT count(*) AS n FROM tasks t JOIN missions m ON m.id = t.mission_id WHERE m.state = 'running' AND t.state IN ('pending', 'ready', 'retry_wait', 'awaiting_approval')")!.n;
  }
  private activeModel(): number {
    let n = this.planning.size;
    for (const r of this.running.values()) if (r.usesModel) n++;
    return n;
  }
  /** External programs, including test commands. */
  private activeHarness(id?: HarnessId): number {
    let n = 0;
    for (const r of this.running.values()) if (id ? r.harness === id : r.kind === 'harness' || r.kind === 'command') n++;
    return n;
  }

  onPulse(listener: (p: Pulse) => void): () => void {
    this.pulses.add(listener);
    return () => this.pulses.delete(listener);
  }

  /** Stops cleanly. Interrupted tasks go back to the queue and continue after the next start. */
  async close(): Promise<void> {
    this.stopping = true;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    for (const r of this.running.values()) { r.interrupted = true; r.controller.abort(new HiveError('cancelled', 'HIVE is stopping.')); }
    for (const c of this.planning.values()) c.abort(new HiveError('cancelled', 'HIVE is stopping.'));
    // An external program gets a moment to end by itself.
    for (let i = 0; i < 300 && (this.running.size || this.planning.size); i++) await sleep(20);
    this.stopWatchdog();
    this.pool.close();
  }

  /** Ends programs and deletes folders that were left behind when HIVE crashed. The start time proves that a process id still means the same program. */
  private async sweep(): Promise<void> {
    for (const job of this.db.all('SELECT * FROM jobs')) {
      try {
        if (job.pid && job.started && (await startedAt(job.pid)) === job.started) await endFamily(job.pid);
        closeJob(job.folder);
      } catch (error) { console.error('could not clean up after a crash:', error instanceof Error ? error.message : error); }
      if (!this.stopping) this.db.run('DELETE FROM jobs WHERE lease = ?', job.lease);
    }
  }

  /** Continues after a crash or restart. Finished work stays finished. */
  private recover(): void {
    const lost: { id: string; row: Record<string, any> }[] = [];
    this.db.tx(() => {
      for (const row of this.db.all("SELECT * FROM tasks WHERE state = 'running'")) {
        this.db.run("UPDATE attempts SET state = 'lost', error_code = 'worker_crashed', error = 'HIVE stopped while this ran.', finished_at = ? WHERE task_id = ? AND state = 'running'", Date.now(), row.id);
        lost.push({ id: row.id, row });
      }
      const waiting = this.db.run("UPDATE tasks SET state = 'ready', retry_at = NULL WHERE state = 'retry_wait'");
      for (const m of this.db.all('SELECT id, running_since FROM missions WHERE running_since IS NOT NULL')) {
        // Count the time until the last recorded event, not the time HIVE was off.
        const last = this.db.get<{ at: number | null }>('SELECT max(at) AS at FROM events WHERE mission_id = ?', m.id)?.at ?? m.running_since;
        this.store.addUsage(m.id, { activeMs: Math.max(0, last - m.running_since) });
        this.store.patchMission(m.id, { running_since: null });
      }
      for (const { row } of lost) this.retryOrFail(row, new HiveError('worker_crashed', 'HIVE stopped while this ran.'), 0);
      if (lost.length || waiting) this.db.event('system.recovered', {}, { interrupted: lost.length, waiting });
    });
    for (const row of this.db.all('SELECT DISTINCT t.mission_id AS m, a.agent_id AS a FROM attempts a JOIN tasks t ON t.id = a.task_id JOIN missions s ON s.id = t.mission_id WHERE s.state IN (\'running\', \'paused\') AND a.agent_id IS NOT NULL')) this.crew(row.m).add(row.a);
    for (const { id } of this.db.all("SELECT id FROM missions WHERE state = 'running'")) { this.db.tx(() => this.promote(id)); this.finishIfDone(id); }
    setImmediate(() => this.pump());
  }

  // ── Scheduler ──────────────────────────────────────────────────────────

  private crew(missionId: string): Set<string> {
    let set = this.recruited.get(missionId);
    if (!set) this.recruited.set(missionId, (set = new Set()));
    return set;
  }

  /** Makes every task ready whose dependencies are done. */
  private promote(missionId: string, after?: string): void {
    const rows = this.db.all(`SELECT t.* FROM tasks t WHERE t.mission_id = ? AND t.state = 'pending' ${after ? 'AND t.id IN (SELECT task_id FROM deps WHERE needs = ?)' : ''}
      AND NOT EXISTS (SELECT 1 FROM deps d JOIN tasks n ON n.id = d.needs WHERE d.task_id = t.id AND n.state != 'succeeded'
        AND NOT (json_extract(n.spec, '$.optional') = 1 AND n.state IN ('failed', 'blocked')))`, missionId, ...(after ? [after] : []));
    for (const row of rows) {
      const gate = JSON.parse(row.spec).gate && !row.approved;
      this.db.run('UPDATE tasks SET state = ?, ready_at = ? WHERE id = ?', gate ? 'awaiting_approval' : 'ready', Date.now(), row.id);
      this.db.event(gate ? 'task.awaiting_approval' : 'task.ready', { mission: missionId, task: row.id });
    }
  }

  /** Fills free capacity. Runs only when something changed: an idle HIVE does not poll. */
  pump(): void {
    if (this.stopping) return;
    if (this.pumping) { this.pumpAgain = true; return; }
    this.pumping = true;
    try {
      do { this.pumpAgain = false; this.fill(); } while (this.pumpAgain);
    } finally { this.pumping = false; }
    if (this.running.size || this.planning.size || this.hold) this.startWatchdog();
  }

  private fill(): void {
    if (this.halted) return;
    const limits = effectiveLimits(this.settings);
    const missions = this.db.all("SELECT * FROM missions WHERE state IN ('running', 'planning')");
    if (!missions.length) { this.setHold(null); return; }
    this.setHold(this.outsideHold ?? this.governor.hold(this.settings));
    if (this.hold) return;
    const active = new Map<string, number>();
    for (const r of this.running.values()) active.set(r.missionId, (active.get(r.missionId) ?? 0) + 1);

    for (const m of missions.filter((x) => x.state === 'planning' && !this.planning.has(x.id))) {
      if (this.activeModel() < limits.model) void this.draftPlan(m.id);
    }
    const queue = missions.filter((m) => m.state === 'running' && !(this.simHold.get(m.id)! > Date.now()));
    // Missions whose running calls may use up the remaining tokens. They wait for the true numbers.
    const saving = new Set<string>();
    while (queue.length && this.running.size < limits.workers) {
      // Fair share: the mission with the fewest running tasks goes first, then the one served longest ago.
      queue.sort((a, b) => (active.get(a.id) ?? 0) - (active.get(b.id) ?? 0) || (this.served.get(a.id) ?? 0) - (this.served.get(b.id) ?? 0));
      const m = queue[0]!;
      const budget: Budget = JSON.parse(m.budget);
      const noModel = this.activeModel() >= limits.model || saving.has(m.id);
      const full = this.activeHarness() >= this.settings.maxHarnessSlots;
      const mine: Mission['harnesses'] = JSON.parse(m.options).harnesses ?? {};
      const busy = HARNESS_IDS.filter((id) => mine[id] && (this.activeHarness(id) >= this.settings.harnesses[id].slots || (mine[id].source === 'local' && this.activeModel() >= limits.model)));
      const noTools = [...this.running.values()].filter((r) => r.kind === 'tool').length >= limits.tools;
      const row = (active.get(m.id) ?? 0) >= budget.maxParallel ? undefined
        : this.db.get(`SELECT * FROM tasks WHERE mission_id = ? AND state = 'ready' ${noModel ? "AND executor != 'model'" : ''} ${noTools ? "AND executor != 'tool'" : ''} ${full ? "AND executor NOT IN ('harness', 'command')" : busy.length ? `AND coalesce(json_extract(spec, '$.harness.id'), '') NOT IN (${busy.map((b) => `'${b}'`).join(', ')})` : ''} ORDER BY priority DESC, ord LIMIT 1`, m.id);
      if (!row) { queue.shift(); continue; }
      const mission = this.store.mission(m.id);
      const tokens = row.executor === 'model' ? this.foresee(row) : 0;
      const reserved = [...this.running.values()].reduce((sum, r) => sum + (r.missionId === m.id ? r.tokens : 0), 0);
      const over = this.overBudget(mission, row.executor) ?? (tokens ? tokensShort(mission, tokens) : null);
      if (over) { this.pause(m.id, over); queue.shift(); continue; }
      if (tokens && reserved && tokensShort(mission, tokens + reserved)) { saving.add(m.id); continue; }
      if (!this.claim(row, budget, tokens)) { queue.shift(); continue; }
      active.set(m.id, (active.get(m.id) ?? 0) + 1);
      this.served.set(m.id, ++this.clock);
    }
  }

  /** Tokens that a model call may use: the text it gets, as an estimate, and the longest answer it may give. */
  private foresee(row: Record<string, any>): number {
    const spec: TaskSpec = JSON.parse(row.spec);
    const size = (sql: string, ...params: string[]) => this.db.get<{ n: number | null }>(sql, ...params)?.n ?? 0;
    let context = size('SELECT sum(a.bytes) AS n FROM deps d JOIN tasks t ON t.id = d.needs JOIN artifacts a ON a.id = t.artifact_id WHERE d.task_id = ?', row.id);
    if (spec.range) context += spec.range[1] - spec.range[0];
    else for (const name of spec.inputs ?? []) context += size('SELECT bytes AS n FROM artifacts WHERE mission_id = ? AND name = ? ORDER BY version DESC LIMIT 1', row.mission_id, `input/${name}`);
    const m = this.store.missionRow(row.mission_id);
    const fixed = 1200 + ROLES[spec.role].prompt.length + m.objective.length + m.constraints.length + spec.description.length;
    return Math.ceil((Math.min(context, ROLES[spec.role].contextChars) + fixed) / 4) + this.settings.outputTokens;
  }

  /** The working time of a mission runs while at least one of its tasks does. Waiting for the owner or for capacity is free. */
  private startClock(missionId: string): void {
    this.db.run('UPDATE missions SET running_since = ? WHERE id = ? AND running_since IS NULL', Date.now(), missionId);
  }
  private stopClock(missionId: string): void {
    const since = this.db.get<{ s: number | null }>('SELECT running_since AS s FROM missions WHERE id = ?', missionId)?.s;
    if (!since) return;
    this.store.addUsage(missionId, { activeMs: Math.max(0, Date.now() - since) });
    this.store.patchMission(missionId, { running_since: null });
  }

  /** Holds back new tasks for a reason outside the engine, such as a measurement. */
  holdFor(reason: string | null): void { this.outsideHold = reason; this.pump(); }

  private setHold(reason: string | null): void {
    if (reason === this.hold) return;
    this.hold = reason;
    this.db.event(reason ? 'governor.hold' : 'governor.release', {}, reason ? { reason } : {});
  }

  private choose(role: RoleId, missionId: string, avoid: string | null, maxAgents: number): { resident: Resident; standIn: boolean } | null {
    const crew = this.crew(missionId);
    // Agents that left the colony no longer count, or their mission could wait for them forever.
    let here = 0;
    for (const id of crew) if (this.residents.has(id)) here++;
    const full = here >= maxAgents;
    let best: Resident | null = null;
    let fallback: Resident | null = null;
    const better = (a: Resident, b: Resident | null) => !b || Number(a.agent.id === avoid) - Number(b.agent.id === avoid) < 0 || ((a.agent.id === avoid) === (b.agent.id === avoid) && a.lastUsed < b.lastUsed);
    for (const r of this.residents.values()) {
      if (r.busy || (full && !crew.has(r.agent.id))) continue;
      if (r.agent.role === role) { if (better(r, best)) best = r; }
      // When everyone with the role is busy, another agent stands in. Permissions belong to the task, so nothing widens.
      else if (r.agent.role !== 'courier' && better(r, fallback)) fallback = r;
    }
    if (best) return { resident: best, standIn: false };
    return fallback ? { resident: fallback, standIn: true } : null;
  }

  private claim(row: Record<string, any>, budget: Budget, tokens: number): boolean {
    const chosen = this.choose(row.role, row.mission_id, row.agent_id, budget.maxAgents);
    if (!chosen) return false;
    const { resident, standIn } = chosen;
    const lease = newId('lease');
    const attempt = row.attempt + 1;
    const now = Date.now();
    const spec: TaskSpec = JSON.parse(row.spec);
    const agentId = resident.agent.id;
    const local = !!spec.harness && this.store.mission(row.mission_id).harnesses[spec.harness.id]?.source === 'local';
    this.db.tx(() => {
      if (!this.db.run("UPDATE tasks SET state = 'running', attempt = ?, lease = ?, agent_id = ?, started_at = ?, error = NULL WHERE id = ? AND state = 'ready'", attempt, lease, agentId, now, row.id)) throw new HiveError('conflict', 'The task was taken already.');
      this.db.run("INSERT INTO attempts (task_id, attempt, lease, agent_id, state, started_at) VALUES (?, ?, ?, ?, 'running', ?)", row.id, attempt, lease, agentId, now);
      this.startClock(row.mission_id);
      this.db.event('task.assigned', { mission: row.mission_id, task: row.id, agent: agentId }, { attempt, title: spec.title, ...(standIn ? { standIn } : {}) });
      this.deliverContext(row, spec, agentId, attempt, budget);
      this.db.event('task.started', { mission: row.mission_id, task: row.id, agent: agentId }, { attempt, executor: spec.executor, ...(spec.harness ? { tool: spec.harness.id } : {}), waited: row.ready_at ? now - row.ready_at : 0 });
    });
    resident.busy = true;
    resident.lastUsed = ++this.clock;
    this.crew(row.mission_id).add(agentId);
    const running: Running = {
      taskId: row.id, missionId: row.mission_id, agentId, lease, kind: spec.executor, controller: new AbortController(), lastBeat: now, interrupted: false, tokens, harness: spec.harness?.id ?? null, usesModel: spec.executor === 'model' || local, pid: null,
      stallMs: spec.executor === 'model' ? this.options.modelStallMs ?? 120_000 : spec.executor === 'simulated' ? this.options.simStallMs ?? 2500 : Infinity,
    };
    this.running.set(row.id, running);
    this.peak.workers = Math.max(this.peak.workers, this.running.size);
    this.peak.model = Math.max(this.peak.model, this.activeModel());
    this.peak.tools = Math.max(this.peak.tools, [...this.running.values()].filter((r) => r.kind === 'tool').length);
    this.peak.harness = Math.max(this.peak.harness, this.activeHarness());
    void this.perform(row, spec, running);
    return true;
  }

  // ── Messages ───────────────────────────────────────────────────────────

  private message(missionId: string, type: MessageType, m: { from?: string | null; to?: string | null; fromTask?: string | null; toTask?: string | null; artifact?: string | null; summary: string }): void {
    let courier: Resident | null = null;
    for (const r of this.residents.values()) if (r.agent.role === 'courier' && (!courier || r.lastUsed < courier.lastUsed)) courier = r;
    if (courier) courier.lastUsed = ++this.clock;
    const summary = redact(m.summary.slice(0, 4000)).slice(0, 300);
    this.db.run('INSERT INTO messages (mission_id, type, from_agent, to_agent, courier, from_task, to_task, artifact_id, summary, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      missionId, type, m.from ?? null, m.to ?? null, courier?.agent.id ?? null, m.fromTask ?? null, m.toTask ?? null, m.artifact ?? null, summary, Date.now());
    this.store.addUsage(missionId, { messages: 1 });
    this.db.event('message.delivered', { mission: missionId, task: m.toTask ?? m.fromTask ?? null, agent: m.to ?? null },
      { kind: type, from: m.from ?? null, to: m.to ?? null, courier: courier?.agent.id ?? null, fromTask: m.fromTask ?? null, artifact: m.artifact ?? null, summary });
  }

  /** Records what an agent receives when it takes a task: the assignment, and each result it builds on. */
  private deliverContext(row: Record<string, any>, spec: TaskSpec, agentId: string, attempt: number, budget: Budget): void {
    const left = budget.maxMessages - JSON.parse(this.store.missionRow(row.mission_id).usage).messages;
    if (left <= 0) return;
    this.message(row.mission_id, 'assignment', { to: agentId, toTask: row.id, summary: spec.title });
    if (attempt > 1) return;
    for (const d of this.db.all("SELECT t.id, t.agent_id, t.artifact_id, t.spec FROM deps d JOIN tasks t ON t.id = d.needs WHERE d.task_id = ? AND t.artifact_id IS NOT NULL ORDER BY t.ord LIMIT ?", row.id, Math.max(0, left - 1))) {
      const from = JSON.parse(d.spec) as TaskSpec;
      this.message(row.mission_id, from.output === 'findings' ? 'evidence' : from.role === 'verifier' || from.role === 'critic' ? 'verification_result' : 'dependency_result', { from: d.agent_id, to: agentId, fromTask: d.id, toTask: row.id, artifact: d.artifact_id, summary: from.title });
    }
  }

  // ── Execution ──────────────────────────────────────────────────────────

  private async perform(row: Record<string, any>, spec: TaskSpec, r: Running): Promise<void> {
    const timer = setTimeout(() => r.controller.abort(new HiveError('timeout', `This took longer than ${Math.round(spec.timeoutMs / 1000)} seconds.`)), spec.timeoutMs);
    let outcome: Outcome1 | null = null;
    let failure: HiveError | null = null;
    let records: CheckRecord[] = [];
    try {
      const mission = this.store.mission(row.mission_id);
      // Checked again at the moment of use, not only when the mission starts.
      const modelScope = isRemote(this.settings) ? 'model.remote' : 'model.local';
      for (const scope of taskScopes(spec, modelScope)) if (!mission.grantedScopes.includes(scope)) throw new HiveError('forbidden', `This mission has no permission for "${scope}".`);
      outcome = await this.produce(mission, row, spec, r);
      if (r.controller.signal.aborted) throw abortReason(r.controller.signal);
      if (Buffer.byteLength(outcome.produced.content) > MAX_ARTIFACT) throw new HiveError('limit_exceeded', 'The result is larger than 1 MB.');
      const sources = (spec.inputs ?? []).map((name) => ({ name, text: this.input(mission.id, name) }));
      records = runChecks(spec.checks.filter((c) => c.kind !== 'tool_verdict'), outcome.produced, sources);
      const bad = records.find((c) => c.verdict === 'fail');
      if (bad) failure = new HiveError('check_failed', bad.detail);
      const t = outcome.produced.tool;
      if (t?.verdict) records.push({ check: spec.title, method: spec.executor === 'simulated' ? 'simulated' : 'objective', verdict: t.verdict, detail: t.detail ?? '' });
    } catch (error) {
      failure = r.controller.signal.aborted ? abortReason(r.controller.signal) : asHiveError(error);
      if (failure.code === 'internal') console.error('task failed unexpectedly:', failure.message);
    } finally { clearTimeout(timer); }

    this.running.delete(r.taskId);
    const resident = this.residents.get(r.agentId);
    if (resident) resident.busy = false;
    try {
      if (![...this.running.values()].some((other) => other.missionId === r.missionId)) this.stopClock(r.missionId);
      this.settle(spec, r, outcome, failure, records);
      this.finishIfDone(r.missionId);
    } catch (error) {
      // Nothing should fail here, except when HIVE is closing. The task must not stay "running" without a worker.
      if (!this.stopping) {
        console.error('could not store a result:', error instanceof Error ? error.message : error);
        this.abandon(r);
      }
    }
    if (!this.running.size && !this.planning.size) this.quiet();
    this.pump();
  }

  private async produce(mission: Mission, row: Record<string, any>, spec: TaskSpec, r: Running): Promise<Outcome1> {
    const signal = r.controller.signal;
    switch (spec.executor) {
      case 'simulated': {
        const sim = spec.sim!;
        const failure = sim.failures?.[row.attempt];
        if (failure === 'stall') await sleep(2 ** 30, undefined, { signal }).catch(() => { throw abortReason(signal); });
        let left = failure ? sim.ms * 0.6 : sim.ms;
        while (left > 0) {
          const step = Math.min(left, 500);
          await sleep(step, undefined, { signal }).catch(() => { throw abortReason(signal); });
          r.lastBeat = Date.now();
          left -= step;
        }
        if (failure === 'crash') throw new HiveError('worker_crashed', 'The worker stopped unexpectedly (simulated).');
        if (failure === 'bad_output') throw new HiveError('invalid_output', 'The result did not have the agreed form (simulated).');
        return { produced: { content: sim.output, mediaType: 'text/markdown', ...(sim.verdict ? { tool: { verdict: sim.verdict, detail: sim.output } } : {}) }, model: null, tokens: null };
      }
      case 'system':
        return { produced: { content: deliverable(this.store, mission, row.id), mediaType: 'text/markdown' }, model: null, tokens: null };
      case 'tool': {
        const tool = TOOLS[spec.tool!.name]!;
        const context: ToolContext = {
          inputs: Object.fromEntries((spec.inputs ?? []).map((name) => [name, this.input(mission.id, name)])),
          results: this.results(row.id).map((d) => ({ key: d.key, title: d.title, content: d.content })),
          workspace: tool.scopes.includes('workspace.read') && mission.workspace ? checkWorkspace(mission.workspace, this.options.dataDir ?? '/nonexistent') : null,
        };
        const result = await this.pool.run(spec.tool!.name, spec.tool!.args, context, signal);
        return { produced: { content: result.markdown ?? JSON.stringify(result.data ?? {}, null, 2), mediaType: result.markdown ? 'text/markdown' : 'application/json', tool: result }, model: null, tokens: null };
      }
      case 'model': return this.ask(mission, row, spec, r);
      case 'harness': return this.delegate(mission, row, spec, r);
      case 'command': return this.tryOut(mission, row, spec, r);
    }
  }

  /** Notes the folder and process of an external program, so that both can be cleaned up even after a crash. */
  private job(row: Record<string, any>, r: Running): (folder: string, pid: number | null) => void {
    return (folder, pid) => {
      r.pid = pid;
      if (!pid) { this.db.run('INSERT OR REPLACE INTO jobs (lease, mission_id, task_id, folder, pid, started, at) VALUES (?, ?, ?, ?, NULL, NULL, ?)', r.lease, r.missionId, row.id, folder, Date.now()); return; }
      this.db.run('UPDATE jobs SET pid = ? WHERE lease = ?', pid, r.lease);
      void startedAt(pid).then((at) => { if (!this.stopping && at) this.db.run('UPDATE jobs SET started = ? WHERE lease = ?', at, r.lease); }).catch(() => { /* HIVE is closing */ });
    };
  }
  private jobDone(r: Running): void { r.pid = null; if (this.db.open) this.db.run('DELETE FROM jobs WHERE lease = ?', r.lease); }

  /** Lets an external coding tool do a task. It works in a private copy and returns text and, if allowed, a patch. */
  private async delegate(mission: Mission, row: Record<string, any>, spec: TaskSpec, r: Running): Promise<Outcome1> {
    const { id, access } = spec.harness!;
    const tool = HARNESSES[id];
    const settings = this.settings.harnesses[id];
    const planned = mission.harnesses[id];
    if (!settings.enabled || !planned) throw new HiveError('forbidden', `${tool.label} has been turned off in Settings.`);
    const parts: ContextPart[] = (spec.inputs ?? []).map((name, i) => { const text = this.input(mission.id, name); return { name, content: i === 0 && spec.range ? text.slice(...spec.range) : text }; });
    const results = this.results(row.id);
    for (const d of results) parts.push({ name: d.title, content: readable(d.content) });
    const earlier = this.db.get('SELECT b.data FROM tasks t JOIN artifacts a ON a.id = t.artifact_id JOIN blobs b ON b.sha256 = a.sha256 WHERE t.replaced_by = ?', row.id);
    if (earlier) parts.push({ name: 'Your earlier attempt', content: readable(earlier.data) });
    const { system, prompt, truncated } = buildPrompt(mission, spec, parts, [...new Set([row.feedback, row.error])].filter(Boolean).join('\nLater: ') || null, null, true);
    if (truncated.length) this.db.event('task.context_cut', { mission: mission.id, task: row.id, agent: r.agentId }, { parts: truncated });
    // The place of the files is given by the working folder. The prompt never names the owner's folder.
    const where = access === 'none' ? 'You have no files here. Everything you need is in this message.' : access === 'read' ? 'The project is in your working folder. Read what you need. You cannot change anything.' : 'The project is in your working folder. It is a private copy, so you may edit it. You cannot reach anything outside it.';
    const structured = access !== 'write' && spec.output !== 'text';
    const local = planned.source === 'local' ? { url: this.toolServer().url, model: planned.model, contextTokens: this.settings.contextTokens } : null;
    this.db.run('UPDATE tasks SET model = ? WHERE id = ? AND lease = ?', planned.model || tool.label, row.id, r.lease);
    this.store.addUsage(mission.id, { harnessRuns: 1 });
    this.db.event('tool.started', { mission: mission.id, task: row.id, agent: r.agentId }, { tool: id, access, source: planned.source, model: planned.model || null });
    const book = (u: TokenUse) => {
      this.store.addUsage(mission.id, { harnessTokens: u.promptTokens + u.completionTokens });
      this.db.run('UPDATE attempts SET prompt_tokens = ?, completion_tokens = ? WHERE task_id = ? AND lease = ?', u.promptTokens, u.completionTokens, row.id, r.lease);
    };
    let lastPulse = 0;
    const from = Date.now();
    try {
      const answer = await runHarness({
        harness: tool, settings: { ...settings, model: planned.model }, access, local, signal: r.controller.signal, prompt: `${system}\n${where}\n\n${prompt}`,
        schema: structured ? toJsonSchema(OUTPUT_SCHEMAS[spec.output]) as Record<string, unknown> : null, lineage: `${mission.id}:${mission.depth}`,
        workspace: access === 'none' || !mission.workspace ? null : checkWorkspace(mission.workspace, this.options.dataDir ?? '/nonexistent'),
        patches: access === 'none' ? [] : results.flatMap((d) => parseProposal(d.content)?.patch ?? []),
        onJob: this.job(row, r),
        onSign: (chars, used) => {
          r.lastBeat = Date.now();
          if (used || r.lastBeat - lastPulse > 500) { lastPulse = r.lastBeat; for (const p of this.pulses) p({ taskId: row.id, missionId: mission.id, chars, ...(used ? { note: `${used.name} ${used.detail}`.trim() } : {}) }); }
        },
      });
      book(answer.tokens);
      const info = { tool: id, source: planned.source, model: answer.model, toolUses: answer.toolUses, ms: answer.ms, startedMs: answer.startedMs };
      this.db.event('tool.ended', { mission: mission.id, task: row.id, agent: r.agentId }, { ...info, ok: true });
      const model = answer.model || tool.label;
      const tokens = { prompt: answer.tokens.promptTokens, completion: answer.tokens.completionTokens };
      if (access === 'write') {
        if (!answer.patch!.changes.length) throw new HiveError('invalid_output', 'The tool changed no file.');
        const proposal: Proposal = { summary: answer.text.trim().slice(0, 6000), patch: answer.patch!.text, changes: answer.patch!.changes, by: tool.label, leftOut: answer.leftOut, ignored: answer.patch!.ignored };
        return { produced: { content: JSON.stringify(proposal, null, 2), mediaType: 'application/json' }, model, tokens, info };
      }
      if (!structured) {
        if (!answer.text.trim()) throw new HiveError('invalid_output', 'The tool gave an empty answer.');
        return { produced: { content: answer.text.trim(), mediaType: 'text/markdown' }, model, tokens, info };
      }
      return { produced: { content: JSON.stringify(readAnswer(answer.text, spec), null, 2), mediaType: 'application/json' }, model, tokens, info };
    } catch (error) {
      const failure = asHiveError(error);
      if (failure.usage) book(failure.usage);
      if (this.db.open) this.db.event('tool.ended', { mission: mission.id, task: row.id, agent: r.agentId }, { tool: id, ok: false, ms: Date.now() - from, reason: redact(failure.message).slice(0, 300) });
      throw error;
    } finally { this.jobDone(r); }
  }

  /** Applies a change to a fresh copy and, if the owner gave one, runs the test command there. */
  private async tryOut(mission: Mission, row: Record<string, any>, spec: TaskSpec, r: Running): Promise<Outcome1> {
    if (!mission.workspace) throw new HiveError('forbidden', 'No folder was authorised for this mission.');
    const found = this.results(row.id).flatMap((d) => { const p = parseProposal(d.content); return p ? [{ key: d.key, patch: p.patch }] : []; })[0] ?? null;
    if (spec.verifies && !found) throw new HiveError('not_found', 'There is no change to try, because the tool did not produce one.');
    try {
      const t = await tryPatch({
        workspace: checkWorkspace(mission.workspace, this.options.dataDir ?? '/nonexistent'), patch: found?.patch ?? null, command: spec.command ?? null, signal: r.controller.signal,
        onJob: this.job(row, r), onSign: () => { r.lastBeat = Date.now(); },
      });
      const record: TrialRecord = { proposal: found?.key ?? null, ...t };
      // Before the change, failing tests are a fact about the project and no fault of anybody here.
      const verdict: Verdict | undefined = !found ? undefined : t.applies && t.passed !== false ? 'pass' : 'fail';
      return { produced: { content: JSON.stringify(record, null, 2), mediaType: 'application/json', ...(verdict ? { tool: { verdict, detail: t.detail } } : {}) }, model: null, tokens: null };
    } finally { this.jobDone(r); }
  }

  /** Which limit a mission has reached, in words, or null. A mission shares its limits with the missions that its tools asked for. */
  private overBudget(m: Mission, next: ExecutorKind = 'system'): string | null {
    const own = overBudget(m, next);
    if (own) return own;
    const root = m.parentMission ? this.db.get('SELECT * FROM missions WHERE id = ?', m.parentMission) : null;
    const top = root ? this.store.mission(root.id) : m;
    const family = this.db.all<{ id: string }>('SELECT id FROM missions WHERE parent_mission = ?', top.id).map((c) => this.store.mission(c.id));
    if (!family.length) return null;
    const usage = { ...top.usage };
    for (const c of family) for (const k of ['modelCalls', 'promptTokens', 'completionTokens', 'harnessRuns'] as const) usage[k] += c.usage[k];
    const over = overBudget({ ...top, usage: { ...usage, activeMs: 0, outputBytes: 0 } }, next);
    return over && `${over} It shares them with the missions that its tools asked for.`;
  }

  private async ask(mission: Mission, row: Record<string, any>, spec: TaskSpec, r: Running): Promise<Outcome1> {
    const agent = this.residents.get(r.agentId)?.agent;
    const own = agent?.customRole ? this.customRoles.get(agent.customRole) : undefined;
    // Someone who stands in for another role leaves the instructions of their own role at home.
    const custom = own?.base === spec.role ? own : null;
    const parts: ContextPart[] = (spec.inputs ?? []).map((name, i) => {
      const text = this.input(mission.id, name);
      return { name, content: i === 0 && spec.range ? text.slice(...spec.range) : text };
    });
    for (const d of this.results(row.id)) parts.push({ name: d.title, content: readable(d.content) });
    const { system, prompt, truncated } = buildPrompt(mission, spec, parts, [...new Set([row.feedback, row.error])].filter(Boolean).join('\nLater: ') || null, custom);
    if (truncated.length) this.db.event('task.context_cut', { mission: mission.id, task: row.id, agent: r.agentId }, { parts: truncated });
    const model = custom?.model || this.settings.roleModels[spec.role] || mission.model || await this.pickModel();
    if (Math.ceil((system.length + prompt.length) / 4) + this.settings.outputTokens > this.settings.contextTokens) throw new HiveError('context_exceeded', 'The material does not fit into the context of the model. Raise the context size or use fewer inputs.');
    this.db.run('UPDATE tasks SET model = ? WHERE id = ? AND lease = ?', model, row.id, r.lease);
    let lastPulse = 0;
    const count = (u: TokenUse) => this.db.run('UPDATE attempts SET prompt_tokens = ?, completion_tokens = ? WHERE task_id = ? AND lease = ?', u.promptTokens, u.completionTokens, row.id, r.lease);
    const answer = await this.call(mission.id, {
      model, system, prompt, schema: toJsonSchema(OUTPUT_SCHEMAS[spec.output]), schemaName: spec.output, maxTokens: this.settings.outputTokens, contextTokens: this.settings.contextTokens,
      temperature: row.attempt > 0 ? 0.5 : 0.2, seed: (mission.seed + hash32(spec.key) + row.attempt) % 2 ** 31, keepAlive: effectiveLimits(this.settings).keepAlive,
    }, r.controller.signal, (chars) => {
      r.lastBeat = Date.now();
      if (r.lastBeat - lastPulse > 500) { lastPulse = r.lastBeat; for (const p of this.pulses) p({ taskId: row.id, missionId: mission.id, chars }); }
    }, count);
    const value = readAnswer(answer.text, spec);
    const isText = spec.output === 'text';
    const extra = isText && value.open_questions?.length ? `\n\n### Open questions\n\n${value.open_questions.map((q: string) => `- ${q}`).join('\n')}` : '';
    return {
      produced: { content: isText ? value.text.trim() + extra : JSON.stringify(value, null, 2), mediaType: isText ? 'text/markdown' : 'application/json' },
      model: answer.model, tokens: { prompt: answer.promptTokens, completion: answer.completionTokens },
    };
  }

  /** One model call. Its tokens count against the mission even when the answer is cut off, stopped or rejected. */
  private async call(missionId: string, request: GenerateRequest, signal: AbortSignal, onProgress: (chars: number) => void, count?: (u: TokenUse) => void): Promise<GenerateResult> {
    this.store.addUsage(missionId, { modelCalls: 1 });
    const book = (u: TokenUse) => { this.store.addUsage(missionId, { promptTokens: u.promptTokens, completionTokens: u.completionTokens }); count?.(u); };
    let chars = 0;
    try {
      const answer = await this.provider().generate(request, signal, (n) => { chars = n; onProgress(n); });
      book(answer);
      return answer;
    } catch (error) {
      const used = error instanceof HiveError ? error.usage : undefined;
      // Without a report from the server, what had arrived is estimated.
      if (used) book(used);
      else if (chars) book({ promptTokens: estimateTokens(request.system + request.prompt), completionTokens: Math.ceil(chars / 4) });
      throw error;
    }
  }

  private input(missionId: string, name: string): string {
    const row = this.db.get('SELECT b.data FROM artifacts a JOIN blobs b ON b.sha256 = a.sha256 WHERE a.mission_id = ? AND a.name = ? ORDER BY version DESC LIMIT 1', missionId, `input/${name}`);
    if (!row) throw new HiveError('not_found', `The input "${name}" is missing.`);
    return row.data;
  }

  /** Results of direct dependencies only. A task never sees the rest of the mission. */
  private results(taskId: string): { key: string; title: string; content: string }[] {
    return this.db.all('SELECT t.key, t.spec, b.data FROM deps d JOIN tasks t ON t.id = d.needs JOIN artifacts a ON a.id = t.artifact_id JOIN blobs b ON b.sha256 = a.sha256 WHERE d.task_id = ? ORDER BY t.ord', taskId)
      .map((r) => ({ key: r.key, title: JSON.parse(r.spec).title, content: r.data }));
  }

  // ── Results ────────────────────────────────────────────────────────────

  private settle(spec: TaskSpec, r: Running, outcome: Outcome1 | null, failure: HiveError | null, records: CheckRecord[]): void {
    this.db.tx(() => {
      const row = this.db.get('SELECT * FROM tasks WHERE id = ?', r.taskId);
      // The lease is the fence: after a cancellation or a newer attempt, a late result changes nothing.
      if (!row || row.lease !== r.lease || row.state !== 'running') {
        if (row) this.db.event('task.discarded', { mission: r.missionId, task: r.taskId, agent: r.agentId }, { reason: 'The task had already moved on.' });
        return;
      }
      const now = Date.now();
      const endAttempt = (state: string, error: HiveError | null) => this.db.run('UPDATE attempts SET state = ?, error_code = ?, error = ?, finished_at = ? WHERE task_id = ? AND lease = ?', state, error?.code ?? null, error ? redact(error.message) : null, now, r.taskId, r.lease);
      for (const c of records) this.record(row, c);

      if (failure) {
        if (r.interrupted || failure.code === 'provider_unavailable') {
          endAttempt('interrupted', failure);
          this.db.run("UPDATE tasks SET state = 'ready', lease = NULL, started_at = NULL WHERE id = ?", row.id);
          this.db.event('task.interrupted', { mission: r.missionId, task: row.id, agent: r.agentId }, { reason: failure.message });
          if (!r.interrupted && this.store.missionRow(r.missionId).state === 'running') this.pause(r.missionId, failure.message);
          return;
        }
        endAttempt('failed', failure);
        this.db.run('UPDATE agents SET failed = failed + 1 WHERE id = ?', r.agentId);
        const resident = this.residents.get(r.agentId);
        if (resident) resident.agent.failed++;
        this.retryOrFail(row, failure);
        return;
      }

      const { produced, model } = outcome!;
      const critique = spec.output === 'critique' && (spec.executor === 'model' || spec.executor === 'harness') ? JSON.parse(produced.content) as { verdict: Verdict; issues: string[] } : null;
      const sources = this.db.all('SELECT t.artifact_id FROM deps d JOIN tasks t ON t.id = d.needs WHERE d.task_id = ? AND t.artifact_id IS NOT NULL', row.id).map((d) => d.artifact_id as string);
      for (const name of spec.inputs ?? []) sources.push(this.db.get<{ id: string }>('SELECT id FROM artifacts WHERE mission_id = ? AND name = ? ORDER BY version DESC LIMIT 1', r.missionId, `input/${name}`)!.id);
      const artifact = this.store.putArtifact({
        missionId: r.missionId, taskId: row.id, agentId: r.agentId, name: spec.executor === 'system' ? 'deliverable' : `result/${spec.key}`,
        kind: spec.executor === 'system' ? 'deliverable' : spec.role === 'verifier' || spec.role === 'critic' ? 'verification' : 'result', mediaType: produced.mediaType, text: produced.content, sources,
      });
      endAttempt('succeeded', null);
      if (outcome!.info) this.db.run('UPDATE attempts SET info = ? WHERE task_id = ? AND lease = ?', JSON.stringify(outcome!.info), row.id, r.lease);
      this.db.run("UPDATE tasks SET state = 'succeeded', artifact_id = ?, model = coalesce(?, model), error = NULL, finished_at = ? WHERE id = ? AND lease = ?", artifact.id, model, now, row.id, r.lease);
      this.db.run('UPDATE agents SET completed = completed + 1 WHERE id = ?', r.agentId);
      const resident = this.residents.get(r.agentId);
      if (resident) resident.agent.completed++;
      this.store.addUsage(r.missionId, { outputBytes: artifact.bytes });
      if (critique) this.record(row, { check: spec.title, method: 'model', verdict: critique.verdict, detail: critique.issues.join(' ') || 'No problems found.' });
      const verdict = critique?.verdict ?? produced.tool?.verdict ?? null;
      this.db.event('task.succeeded', { mission: r.missionId, task: row.id, agent: r.agentId }, { attempt: row.attempt, ms: now - row.started_at, artifact: artifact.id, verdict, ...(outcome!.tokens ? { tokens: outcome!.tokens } : {}) });
      if (spec.verifies && verdict === 'fail') this.rework(row, spec, critique?.issues.join(' ') || [produced.tool?.detail, spec.executor === 'command' ? (JSON.parse(produced.content) as TrialRecord).output.slice(-1100) : ''].filter(Boolean).join('\n') || 'The check failed.');
      this.promote(r.missionId, row.id);
      const mission = this.store.missionRow(r.missionId);
      const { pressure } = JSON.parse(mission.options) as { pressure?: { after: number; ms: number } };
      if (pressure && this.db.get<{ n: number }>("SELECT count(*) AS n FROM tasks WHERE mission_id = ? AND state = 'succeeded'", r.missionId)!.n === pressure.after) this.simulatePressure(r.missionId, pressure.ms);
    });
  }

  /** Ends a task whose result could not be stored. */
  private abandon(r: Running): void {
    this.db.tx(() => {
      const row = this.db.get("SELECT * FROM tasks WHERE id = ? AND lease = ? AND state = 'running'", r.taskId, r.lease);
      if (!row) return;
      const failure = new HiveError('internal', 'HIVE could not store this result.');
      this.db.run("UPDATE attempts SET state = 'failed', error_code = ?, error = ?, finished_at = ? WHERE task_id = ? AND lease = ?", failure.code, failure.message, Date.now(), r.taskId, r.lease);
      this.failTask(row, failure, false);
    });
    this.finishIfDone(r.missionId);
  }

  private record(row: Record<string, any>, c: CheckRecord): void {
    this.db.run('INSERT INTO verifications (mission_id, task_id, attempt, name, method, verdict, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', row.mission_id, row.id, row.attempt, c.check, c.method, c.verdict, redact(c.detail.slice(0, 4000)).slice(0, 2000), Date.now());
    if (c.method !== 'structure' || c.verdict !== 'pass') this.db.event('verification.recorded', { mission: row.mission_id, task: row.id, agent: row.agent_id }, { check: c.check, method: c.method, verdict: c.verdict, detail: redact(c.detail.slice(0, 4000)).slice(0, 300) });
  }

  private retryOrFail(row: Record<string, any>, failure: HiveError, delay?: number): void {
    const spec: TaskSpec = JSON.parse(row.spec);
    const used = this.db.get<{ n: number }>("SELECT count(*) AS n FROM attempts WHERE task_id = ? AND state != 'interrupted'", row.id)!.n;
    const m = this.store.mission(row.mission_id);
    if (failure.retryable && used < spec.maxAttempts && m.usage.retries < m.budget.maxRetries) {
      const wait = delay ?? Math.round(Math.min(15_000, (this.options.retryBaseMs ?? 500) * 2 ** (used - 1)) * (0.8 + Math.random() * 0.4));
      this.store.addUsage(m.id, { retries: 1 });
      this.db.run("UPDATE tasks SET state = 'retry_wait', lease = NULL, error = ?, retry_at = ? WHERE id = ?", redact(failure.message), Date.now() + wait, row.id);
      this.db.event('task.retry', { mission: m.id, task: row.id, agent: row.agent_id }, { attempt: used, of: spec.maxAttempts, code: failure.code, reason: redact(failure.message), waitMs: wait });
      this.wake(row.id, wait);
    } else this.failTask(row, failure, true);
  }

  private wake(taskId: string, ms: number): void {
    clearTimeout(this.timers.get(taskId));
    this.timers.set(taskId, setTimeout(() => {
      this.timers.delete(taskId);
      this.db.run("UPDATE tasks SET state = 'ready', retry_at = NULL, ready_at = ? WHERE id = ? AND state = 'retry_wait'", Date.now(), taskId);
      this.pump();
    }, ms));
  }

  private failTask(row: Record<string, any>, failure: HiveError, mayReplan: boolean): void {
    const spec: TaskSpec = JSON.parse(row.spec);
    const message = redact(failure.message);
    this.db.run("UPDATE tasks SET state = 'failed', lease = NULL, error = ?, finished_at = ? WHERE id = ?", message, Date.now(), row.id);
    this.db.event('task.failed', { mission: row.mission_id, task: row.id, agent: row.agent_id }, { code: failure.code, reason: message, optional: !!spec.optional });
    if (spec.optional) { this.promote(row.mission_id, row.id); return; }
    if (mayReplan && failure.retryable && this.canReplan(row, spec, 1)) { this.replan(row, [], message); return; }
    this.block(row.mission_id, row.id);
  }

  private block(missionId: string, taskId: string): void {
    const blocked = this.db.all(`WITH RECURSIVE down(id) AS (SELECT task_id FROM deps WHERE needs = ? UNION SELECT d.task_id FROM deps d JOIN down ON d.needs = down.id)
      SELECT t.id FROM tasks t JOIN down ON down.id = t.id WHERE t.state IN ('pending', 'ready', 'awaiting_approval')`, taskId);
    for (const { id } of blocked) {
      this.db.run("UPDATE tasks SET state = 'blocked', error = 'An earlier task that this one needs has failed.', finished_at = ? WHERE id = ?", Date.now(), id);
      this.db.event('task.blocked', { mission: missionId, task: id });
    }
  }

  // ── Bounded replanning ─────────────────────────────────────────────────

  /** A task is replaced at most once, and a mission has a limited number of replacements. Only this code adds tasks. */
  private canReplan(row: Record<string, any>, spec: TaskSpec, extra: number): boolean {
    const m = this.store.mission(row.mission_id);
    const n = this.db.get<{ n: number }>('SELECT count(*) AS n FROM tasks WHERE mission_id = ?', m.id)!.n;
    return !spec.key.endsWith(REVISION) && !row.replaced_by && spec.executor !== 'system' && m.usage.replans < m.budget.maxReplans && n + extra <= m.budget.maxTasks && m.state !== 'cancelled';
  }

  private rework(verifier: Record<string, any>, spec: TaskSpec, issues: string): void {
    const target = this.db.get('SELECT * FROM tasks WHERE mission_id = ? AND key = ?', verifier.mission_id, spec.verifies!);
    if (!target || target.replaced_by) return;
    const targetSpec: TaskSpec = JSON.parse(target.spec);
    // Picking again among the same changes gives the same one.
    if (targetSpec.tool?.name === 'pick_change') return;
    this.message(verifier.mission_id, 'conflict', { from: verifier.agent_id, to: target.agent_id, fromTask: verifier.id, toTask: target.id, artifact: target.artifact_id, summary: `Rejected: ${targetSpec.title}` });
    if (!this.canReplan(target, targetSpec, 3)) return;
    const checkers = this.db.all("SELECT * FROM tasks WHERE mission_id = ? AND json_extract(spec, '$.verifies') = ? AND replaced_by IS NULL AND state NOT IN ('pending', 'ready', 'awaiting_approval')", verifier.mission_id, targetSpec.key);
    this.replan(target, checkers, `A check found a problem: ${issues}`);
  }

  /** Adds a second version of a task, and of the checks that already judged the first, then points dependents at them. */
  private replan(row: Record<string, any>, checkers: Record<string, any>[], feedback: string): void {
    const missionId = row.mission_id as string;
    const renamed = new Map<string, { id: string; key: string; oldId: string }>();
    let ord = this.db.get<{ n: number }>('SELECT max(ord) AS n FROM tasks WHERE mission_id = ?', missionId)!.n;
    const olds = [row, ...checkers];
    for (const old of olds) renamed.set(old.key, { id: '', key: `${old.key}${REVISION}`, oldId: old.id });
    const swap = (keys: string[]) => keys.map((k) => renamed.get(k)?.key ?? k);
    for (const old of olds) {
      const spec: TaskSpec = JSON.parse(old.spec);
      const next: TaskSpec = { ...spec, key: `${spec.key}${REVISION}`, dependsOn: old === row ? spec.dependsOn : swap(spec.dependsOn), ...(spec.verifies ? { verifies: swap([spec.verifies])[0]! } : {}), ...(spec.sim ? { sim: { ...spec.sim, failures: [] } } : {}) };
      const id = this.insertTask(missionId, next, ++ord, 'pending', old === row ? feedback.slice(0, 1500) : null);
      renamed.get(old.key)!.id = id;
      if (old.approved) this.db.run('UPDATE tasks SET approved = 1 WHERE id = ?', id);
      this.db.run('UPDATE tasks SET replaced_by = ? WHERE id = ?', id, old.id);
    }
    const byOld = new Map([...renamed.values()].map((v) => [v.oldId, v.id]));
    for (const old of olds) {
      for (const { needs } of this.db.all('SELECT needs FROM deps WHERE task_id = ?', old.id)) this.db.run('INSERT INTO deps VALUES (?, ?)', byOld.get(old.id)!, old === row ? needs : byOld.get(needs) ?? needs);
    }
    // Dependents that have not started wait for the new versions.
    for (const [key, { id, oldId }] of renamed) {
      for (const d of this.db.all("SELECT t.id, t.spec FROM deps d JOIN tasks t ON t.id = d.task_id WHERE d.needs = ? AND t.state IN ('pending', 'ready', 'awaiting_approval')", oldId)) {
        if ([...byOld.values()].includes(d.id)) continue;
        this.db.run('DELETE FROM deps WHERE task_id = ? AND needs = ?', d.id, oldId);
        this.db.run('INSERT OR IGNORE INTO deps VALUES (?, ?)', d.id, id);
        const spec: TaskSpec = JSON.parse(d.spec);
        spec.dependsOn = swap(spec.dependsOn);
        if (spec.verifies === key) spec.verifies = renamed.get(key)!.key;
        this.db.run("UPDATE tasks SET spec = ?, state = 'pending' WHERE id = ?", JSON.stringify(spec), d.id);
      }
    }
    layers(this.db.all('SELECT spec FROM tasks WHERE mission_id = ?', missionId).map((t) => JSON.parse(t.spec) as TaskSpec));
    this.store.addUsage(missionId, { replans: 1 });
    this.message(missionId, 'replan_request', { from: row.agent_id, fromTask: row.id, summary: `Try again another way: ${JSON.parse(row.spec).title}` });
    this.db.event('mission.replanned', { mission: missionId, task: row.id }, { reason: redact(feedback).slice(0, 300), tasks: this.store.tasks(missionId).map(brief) });
    this.promote(missionId);
  }

  // ── Finishing ──────────────────────────────────────────────────────────

  private finishIfDone(id: string): void {
    const row = this.db.get('SELECT * FROM missions WHERE id = ?', id);
    if (row?.state !== 'running') return;
    if (this.db.get("SELECT 1 FROM tasks WHERE mission_id = ? AND state NOT IN ('succeeded', 'failed', 'cancelled', 'blocked') LIMIT 1", id)) return;
    this.db.tx(() => {
      const done = this.db.get("SELECT 1 FROM artifacts WHERE mission_id = ? AND kind = 'deliverable'", id);
      const failed = this.db.get("SELECT error, spec FROM tasks WHERE mission_id = ? AND state = 'failed' AND replaced_by IS NULL AND coalesce(json_extract(spec, '$.optional'), 0) != 1 ORDER BY finished_at LIMIT 1", id);
      this.stopClock(id);
      const outcome = done ? judge(this.store, id) : null;
      const error = done ? null : failed ? `"${JSON.parse(failed.spec).title}" failed: ${failed.error}` : 'The mission ended without a deliverable.';
      this.store.patchMission(id, { state: done ? 'completed' : 'failed', outcome, error, finished_at: Date.now() });
      if (done) this.message(id, 'completion', { summary: 'The deliverable is ready.' });
      this.db.event(done ? 'mission.completed' : 'mission.failed', { mission: id }, done ? { outcome } : { error });
    });
    this.ended(id);
  }

  private ended(id: string): void {
    this.recruited.delete(id);
    this.served.delete(id);
    this.simHold.delete(id);
    for (const { task } of this.db.all<{ task: string }>('SELECT id AS task FROM tasks WHERE mission_id = ?', id)) { clearTimeout(this.timers.get(task)); this.timers.delete(task); }
    const waiting = this.waiters.get(id);
    this.waiters.delete(id);
    if (waiting) { const m = this.store.mission(id); for (const w of waiting) w.resolve(m); }
  }

  // ── Model-drafted plans ────────────────────────────────────────────────

  private async draftPlan(id: string): Promise<void> {
    const controller = new AbortController();
    this.planning.set(id, controller);
    this.peak.model = Math.max(this.peak.model, this.activeModel());
    const chosen = this.choose('planner', id, null, LIMITS.agents);
    if (chosen) { chosen.resident.busy = true; chosen.resident.lastUsed = ++this.clock; }
    const agentId = chosen?.resident.agent.id ?? null;
    const timer = setTimeout(() => controller.abort(new HiveError('timeout', 'Drafting the plan took too long.')), 240_000);
    try {
      this.db.event('plan.started', { mission: id, agent: agentId });
      const mission = this.store.mission(id);
      const inputs = this.store.artifacts(id).filter((a) => a.kind === 'input').map((a) => ({ name: a.name.slice(6), mediaType: a.mediaType, text: this.input(id, a.name.slice(6)) }));
      const request: PlanRequest = { objective: mission.objective, constraints: mission.constraints, acceptance: mission.acceptance, inputs, strategy: mission.strategy, mode: mission.mode, template: mission.template, seed: mission.seed, gateFinal: JSON.parse(this.store.missionRow(id).options).gateFinal === true, workspace: mission.workspace };
      const saved = JSON.parse(this.store.missionRow(id).options);
      let plan: Plan | null = null;
      let feedback: string | null = null;
      let limit: string | null = null;
      // The settings may have changed since the mission was created.
      if (isRemote(this.settings) && !JSON.parse(this.store.missionRow(id).options).remoteDraft) throw new HiveError('forbidden', REMOTE_DRAFT);
      for (let attempt = 0; attempt < 2 && !plan; attempt++) {
        limit = this.overBudget(this.store.mission(id), 'model');
        if (limit) break;
        const spec = { role: 'planner' as const, title: 'Draft the plan', description: 'Break the objective into 2 to 5 tasks. Give each a short id. Researchers collect facts, analysts examine and compare, developers work out solutions. Checking and writing the final answer are added for you: do not include them.', output: 'plan' as const };
        const { system, prompt } = buildPrompt(mission, spec, inputs.map((i) => ({ name: i.name, content: i.text.slice(0, 1500) })), feedback, null);
        limit = tokensShort(this.store.mission(id), estimateTokens(system + prompt) + this.settings.outputTokens);
        if (limit) break;
        const answer = await this.call(id, { model: this.settings.roleModels.planner || mission.model!, system, prompt, schema: toJsonSchema(OUTPUT_SCHEMAS.plan), schemaName: 'plan', maxTokens: this.settings.outputTokens, contextTokens: this.settings.contextTokens, temperature: attempt ? 0.5 : 0.2, seed: mission.seed % 2 ** 31, keepAlive: effectiveLimits(this.settings).keepAlive }, controller.signal, () => undefined);
        try {
          const drafted = buildPlan(request, readAnswer(answer.text, { output: 'plan' }) as ModelPlan);
          validatePlan(drafted.tasks, mission.budget.maxTasks, new Set(inputs.map((i) => i.name)));
          plan = { ...drafted, note: `Drafted by ${answer.model}. ${drafted.note}` };
        } catch (error) {
          feedback = asHiveError(error).message;
          this.db.event('plan.rejected', { mission: id, agent: agentId }, { reason: feedback });
        }
      }
      plan ??= { ...buildPlan(request), note: `${limit ?? 'The model did not produce a usable plan.'} This is the standard plan: facts, requirements, solution.` };
      const equipped = await this.equip(assignTools(plan.tasks, saved.roleTools ?? {}));
      if (this.store.missionRow(id).state === 'planning') {
        this.store.patchMission(id, { options: JSON.stringify({ ...saved, harnesses: equipped.harnesses }) });
        this.attachPlan(id, { ...plan, tasks: equipped.tasks }, request);
      }
    } catch (error) {
      const failure = controller.signal.aborted ? abortReason(controller.signal) : asHiveError(error);
      // A plan that was stopped from outside is drafted again later.
      if (!this.stopping && !this.halted && this.db.get("SELECT 1 FROM missions WHERE id = ? AND state = 'planning'", id)) {
        this.db.tx(() => {
          this.store.patchMission(id, { state: 'failed', error: failure.message, finished_at: Date.now() });
          this.db.event('mission.failed', { mission: id }, { error: failure.message });
        });
        this.ended(id);
      }
    } finally {
      clearTimeout(timer);
      this.planning.delete(id);
      // Looked up again: a new name or role replaces the objects of all residents.
      const planner = agentId ? this.residents.get(agentId) : null;
      if (planner) planner.busy = false;
      if (this.db.get('SELECT 1 FROM missions WHERE id = ?', id)) this.db.event('plan.ended', { mission: id, agent: agentId });
      if (!this.running.size && !this.planning.size) this.quiet();
      this.pump();
    }
  }

  // ── Health ─────────────────────────────────────────────────────────────

  private simulatePressure(id: string, ms: number): void {
    this.simHold.set(id, Date.now() + ms);
    this.db.event('governor.hold', { mission: id }, { reason: 'Simulated memory pressure: new tasks wait for a moment.', simulated: true });
    const timer = setTimeout(() => {
      this.timers.delete(`hold-${id}`);
      if (!this.simHold.delete(id)) return;
      this.db.event('governor.release', { mission: id }, { simulated: true });
      this.pump();
    }, ms);
    this.timers.set(`hold-${id}`, timer);
  }

  private startWatchdog(): void {
    if (this.watchdog || this.stopping) return;
    this.watchdog = setInterval(() => {
      const now = Date.now();
      this.governor.sample(this.settings.maxLoadPercent, now);
      for (const id of new Set([...this.running.values()].map((r) => r.missionId))) {
        const over = overTime(this.store.mission(id));
        if (!over) continue;
        for (const r of this.running.values()) if (r.missionId === id && !r.controller.signal.aborted) { r.interrupted = true; r.controller.abort(new HiveError('cancelled', over)); }
        if (this.store.missionRow(id).state === 'running') this.pause(id, over);
      }
      for (const r of this.running.values()) {
        if (now - r.lastBeat > r.stallMs && !r.controller.signal.aborted) {
          this.db.event('task.stalled', { mission: r.missionId, task: r.taskId, agent: r.agentId }, { silentMs: now - r.lastBeat });
          r.controller.abort(new HiveError('stalled', 'No sign of life from the worker.'));
        }
      }
      if (this.hold) this.pump();
      if (!this.running.size && !this.planning.size && !this.hold) this.stopWatchdog();
    }, 500);
  }
  private stopWatchdog(): void { if (this.watchdog) clearInterval(this.watchdog); this.watchdog = null; }

  /** Nothing runs any more. The model server frees the model by itself when its keep-alive time ends. */
  private quiet(): void {
    // Between two tasks of a mission nothing runs for a moment. That does not make the computer less busy.
    if (!this.db.get("SELECT 1 FROM missions WHERE state IN ('running', 'planning') LIMIT 1")) this.governor.idle();
  }
  private get usedModels(): Set<string> {
    return new Set(this.db.all<{ model: string }>('SELECT DISTINCT model FROM tasks WHERE model IS NOT NULL AND finished_at > ?', Date.now() - 600_000).map((r) => r.model));
  }
  /** Only for the emergency stop: other programs may be using the same model. */
  private async unloadModels(): Promise<void> {
    const provider = this.provider();
    if (this.options.provider || !provider.unload) return;
    await Promise.all([...this.usedModels].map((m) => provider.unload!(m)));
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────

const REMOTE_DRAFT = 'To draft this plan, HIVE has to send your objective and the beginning of each document to a model server that is not on this computer. Allow it for this mission, or choose another way to work.';

/** The part of a task that the journal keeps, so that a replay can draw the plan. */
const brief = (t: Task) => ({ id: t.id, missionId: t.missionId, key: t.key, title: t.title, role: t.role, dependsOn: t.dependsOn, executor: t.executor, priority: t.priority, state: t.state, attempt: t.attempt, agentId: t.agentId, replacedBy: t.replacedBy, ...(t.harness ? { harness: t.harness } : {}), ...(t.verifies ? { verifies: t.verifies } : {}), ...(t.gate ? { gate: true } : {}) });

const firstWords = (text: string): string => { const t = text.trim().split('\n')[0]!; return t.length <= 60 ? t.replace(/[.\s]+$/, '') : `${t.slice(0, 57).replace(/\s+\S*$/, '')}…`; };

function clampBudget(b: Budget): Budget {
  const c = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
  return {
    maxTasks: c(b.maxTasks, 1, LIMITS.tasksPerMission), maxAgents: c(b.maxAgents, 1, LIMITS.agents), maxParallel: c(b.maxParallel, 1, LIMITS.workers),
    maxModelCalls: c(b.maxModelCalls, 0, 2000), maxTokens: c(b.maxTokens, 0, 10_000_000), maxDurationMs: c(b.maxDurationMs, 1000, 24 * 3600_000),
    maxRetries: c(b.maxRetries, 0, 1000), maxReplans: c(b.maxReplans, 0, 10), maxOutputBytes: c(b.maxOutputBytes, 1000, 50_000_000), maxMessages: c(b.maxMessages, 0, 50_000),
    maxHarnessRuns: c(b.maxHarnessRuns, 0, LIMITS.harnessRuns),
  };
}

function overTime({ usage, budget }: Mission): string | null {
  if (usage.activeMs < budget.maxDurationMs) return null;
  const minutes = budget.maxDurationMs / 60_000;
  return `The mission reached its limit of ${minutes < 2 ? `${Math.round(minutes * 60)} seconds` : `${Math.round(minutes)} minutes`} of working time.`;
}

/** Whether the tokens that are left cover a model call that may need this many. */
function tokensShort({ usage, budget }: Mission, need: number): string | null {
  const left = budget.maxTokens - usage.promptTokens - usage.completionTokens;
  if (need <= left) return null;
  return `The next model call may need ${need.toLocaleString('en-US')} tokens, and ${Math.max(0, left).toLocaleString('en-US')} of the ${budget.maxTokens.toLocaleString('en-US')} tokens for this mission are left.`;
}

/** Which limit a mission has reached, in words, or null. */
export function overBudget(m: Mission, next: ExecutorKind = 'system'): string | null {
  const { usage: u, budget: b } = m;
  if (next === 'model' && u.modelCalls >= b.maxModelCalls) return `The mission used its ${b.maxModelCalls} model calls.`;
  if (next === 'model' && u.promptTokens + u.completionTokens >= b.maxTokens) return `The mission used its ${b.maxTokens.toLocaleString('en-US')} tokens.`;
  if (next === 'harness' && u.harnessRuns >= b.maxHarnessRuns) return `The mission used its ${b.maxHarnessRuns} runs of external tools.`;
  const time = overTime(m);
  if (time) return time;
  if (u.outputBytes >= b.maxOutputBytes) return 'The mission reached its limit for stored results.';
  return null;
}

/** Findings and evidence as lines, because models read those better than JSON. */
function readable(content: string): string {
  if (!content.startsWith('{')) return content;
  try {
    const v = JSON.parse(content);
    if (Array.isArray(v.evidence)) return v.evidence.map((e: any) => `[${e.id}] ${e.claim} Quote from ${e.source}: "${e.quote}"`).join('\n') || 'No evidence was found.';
    if (Array.isArray(v.findings)) return v.findings.map((f: any) => `- ${f.claim} Quote: "${f.quote}"`).join('\n') || 'Nothing relevant was found.';
    if (typeof v.patch === 'string') return `${v.summary}\n\nThe change as a patch:\n${v.patch}`;
    if (typeof v.applies === 'boolean') return `${v.detail}${v.output ? `\nLast lines of the output:\n${v.output.slice(-3000)}` : ''}`;
    if (v.verdict && Array.isArray(v.issues)) return `Verdict: ${v.verdict}\n${v.issues.map((i: string) => `- ${i}`).join('\n')}`;
  } catch { /* plain text */ }
  return content;
}

function readAnswer(text: string, spec: Pick<TaskSpec, 'output'> & { checks?: CheckSpec[] }): any {
  let value: unknown;
  if (text.length > MAX_ARTIFACT) throw new HiveError('invalid_output', 'The answer was far too long.');
  // No pattern that can backtrack: the text comes from a model, and this runs on the main thread.
  let body = text.trim();
  if (body.startsWith('```')) body = body.slice(body.startsWith('```json') ? 7 : 3);
  if (body.endsWith('```')) body = body.slice(0, -3);
  // Tools without a fixed answer form often put a sentence around the JSON.
  if (!body.startsWith('{')) body = body.slice(Math.max(0, body.indexOf('{')), body.lastIndexOf('}') + 1);
  try { value = JSON.parse(body); } catch { throw new HiveError('invalid_output', 'The answer was not valid JSON.'); }
  return validate(OUTPUT_SCHEMAS[spec.output], value, 'invalid_output', 'answer');
}

/** What the result is worth, from stored checks alone. */
function judge(store: Store, id: string): Outcome {
  if (store.mission(id).mode === 'simulation') return 'simulated';
  const tasks = store.tasks(id);
  const checks = countingChecks(tasks, store.verifications(id));
  if (checks.some((v) => v.verdict !== 'pass')) return 'disputed';
  const code = checks.filter((v) => v.method === 'objective');
  const usesModel = tasks.some((t) => (t.executor === 'model' || t.executor === 'harness') && t.state === 'succeeded');
  const pick = tasks.find((t) => t.tool?.name === 'pick_change' && !t.replacedBy && t.state === 'succeeded');
  if (pick) {
    if (pick.tool!.args.tested && code.some((v) => v.taskId === pick.id)) return 'tested';
    return checks.some((v) => v.method === 'model') ? 'reviewed' : 'unverified';
  }
  if (code.some((v) => v.check === 'Known answer') || (code.length && !usesModel)) return 'verified';
  // A word limit is also checked by code, but it says nothing about the truth of the text.
  if (code.some((v) => tasks.some((t) => t.id === v.taskId && ['number_evidence', 'check_observations'].includes(t.tool?.name ?? '')))) return 'evidence_checked';
  return checks.some((v) => v.method === 'model') ? 'reviewed' : 'unverified';
}

export { toAgent };
