import { join } from 'node:path';
import { HARNESS_IDS, type Budget, type HarnessId, type Mission, type MissionInput, type MissionMode, type StrategyId, type TaskSpec } from '../shared/contracts.ts';
import type { ConditionResult, Experiment, LabRun, SuiteInfo } from '../shared/lab.ts';
import { rng } from '../shared/random.ts';
import { TOOLS } from '../shared/tools.ts';
import { solve, type PackProblem } from '../tools/packing.ts';
import { matches } from './check.ts';
import { Db } from './db.ts';
import { Engine, overBudget } from './engine.ts';
import { HiveError, asHiveError } from './errors.ts';
import { buildPlan } from './plans.ts';
import { newId } from './store.ts';
import { TEMPLATES } from './templates.ts';

interface Job { title: string; tasks: TaskSpec[]; mode: MissionMode; strategy: StrategyId; inputs?: MissionInput[]; objective?: string; workspace?: string; harnesses?: Mission['harnesses']; grade: (engine: Engine, m: Mission) => boolean }
interface Condition { id: string; label: string; note: string; agents: number; workers: number; jobs: () => Job[]; tool?: HarnessId }
interface Suite extends SuiteInfo { conditions: Condition[]; findings: (r: ConditionResult[]) => string[] }

const base = (key: string, title: string, dependsOn: string[], role: TaskSpec['role'] = 'analyst'): Omit<TaskSpec, 'executor'> => ({ key, title, description: title, role, dependsOn, output: 'data', expected: '', checks: [], priority: 5, maxAttempts: 3, timeoutMs: 120_000 });
const completed = (_: Engine, m: Mission) => m.state === 'completed';

// ── Scripted work: only the scheduler is measured ────────────────────────

/** `failing`: the share of pieces that crash, and how often in a row. */
const scripted = (failing = 0.08, times = 1): Job => {
  const random = rng(11);
  const work = Array.from({ length: 60 }, (_, i): TaskSpec => ({ ...base(`w${i}`, `Piece ${i + 1}`, [], (['researcher', 'analyst', 'developer'] as const)[i % 3]!), executor: 'simulated', output: 'text', sim: { ms: 40 + Math.round(random() * 40), output: 'done', failures: random() < failing ? Array(times).fill('crash') : [] } }));
  return { title: 'Scripted work', mode: 'simulation', strategy: 'map_reduce', grade: completed, tasks: [...work,
    { ...base('check', 'Check all', work.map((t) => t.key), 'verifier'), executor: 'simulated', output: 'text', sim: { ms: 60, output: 'checked', verdict: 'pass' } },
    { ...base('file', 'File', ['check'], 'archivist'), executor: 'system', output: 'text' }] };
};

// ── Real computation with a published answer ─────────────────────────────

const PRIME_LIMIT = 6_000_000;
const PRIME_COUNT = 412_849; // π(6,000,000)
const primes = (slices: number): Job => {
  // Later numbers take longer, so slices get narrower: equal steps of n^1.5.
  const edge = (i: number) => Math.round(PRIME_LIMIT * (i / slices) ** (2 / 3));
  const parts = Array.from({ length: slices }, (_, i): TaskSpec => ({ ...base(`p${i}`, `Count slice ${i + 1}`, []), executor: 'tool', tool: { name: 'count_primes', args: { from: edge(i), to: i === slices - 1 ? PRIME_LIMIT : edge(i + 1) } } }));
  return { title: 'Count primes', mode: 'deterministic', strategy: 'map_reduce', tasks: [...parts,
    { ...base('add', 'Add up', parts.map((p) => p.key), 'verifier'), executor: 'tool', tool: { name: 'add_counts', args: { known: PRIME_COUNT } } },
    { ...base('file', 'File', ['add'], 'archivist'), executor: 'system', output: 'text' }],
  grade: (e, m) => m.state === 'completed' && e.store.verifications(m.id).some((v) => v.method === 'objective' && v.verdict === 'pass') };
};

// ── Quality: does competition find better solutions? ─────────────────────

const packs = (methods: string[]): Job[] => Array.from({ length: 10 }, (_, n) => {
  const random = rng(700 + n);
  const problem: PackProblem = { capacity: 400, items: Array.from({ length: 40 }, (_, i) => { const weight = 10 + Math.floor(random() * 90); return { name: `item ${i + 1}`, weight, value: Math.round(weight * (0.7 + random() * 0.7)) }; }) };
  const best = solve(problem, 'every combination', 0).value;
  const tasks = methods.map((method, i): TaskSpec => ({ ...base(`s${i}`, method, [], 'developer'), executor: 'tool', inputs: ['p.json'], tool: { name: 'pack_solve', args: { input: 'p.json', method, seed: n } } }));
  return { title: `Packing ${n + 1}`, mode: 'deterministic', strategy: 'competing', inputs: [{ name: 'p.json', mediaType: 'application/json', text: JSON.stringify(problem) }],
    tasks: [...tasks, { ...base('judge', 'Judge', tasks.map((t) => t.key), 'verifier'), executor: 'tool', inputs: ['p.json'], tool: { name: 'pack_judge', args: { input: 'p.json' } } }, { ...base('file', 'File', ['judge'], 'archivist'), executor: 'system', output: 'text' }],
    grade: (e, m) => { const a = e.store.artifacts(m.id).find((x) => x.name === 'result/judge'); return !!a && JSON.parse(e.store.content(m.id, a.id).text).ranked[0].value === best; } } satisfies Job;
});

// ── A real model, graded against known answers ───────────────────────────

const QUESTIONS: { ask: string; answer: string }[] = [
  { ask: 'How many of the new lamps failed during the lighting trial? Answer with the number as digits.', answer: '2' },
  { ask: 'How many households bought blackout curtains? Answer with the number as digits.', answer: '19' },
  { ask: 'By how many kWh a month did energy use on the quay fall? Answer with the number as digits.', answer: '5500' },
  { ask: 'What share of the asked workers saw trip hazards better: how many out of how many? Answer as "X of Y" with digits.', answer: '27 of 35' },
  { ask: 'Which cost does the residents\' letter say the published figure appears to leave out? Name it in two or three words.', answer: 'wiring' },
];
const questions = (strategy: StrategyId): Job[] => QUESTIONS.map(({ ask, answer }): Job => {
  const inputs = TEMPLATES.find((t) => t.id === 'documents')!.sampleInputs;
  const plan = buildPlan({ objective: ask, constraints: ['Answer in one short sentence.'], acceptance: [], inputs, strategy, mode: 'live', template: null, seed: 7, workspace: null, gateFinal: false });
  // A short answer is right here, so the length check for ordinary documents does not apply.
  const tasks = plan.tasks.map((t) => ({ ...t, checks: t.checks.filter((c) => c.kind !== 'min_chars') }));
  return { title: ask.slice(0, 60), objective: ask, mode: 'live', strategy, tasks, inputs, grade: (e, m) => {
    const written = e.store.artifacts(m.id).filter((a) => /^result\/(write|solve)(~2)?$/.test(a.name)).at(-1);
    return m.state === 'completed' && !!written && matches(e.store.content(m.id, written.id).text, answer);
  } };
});

// ── Coding tools, all with the same model on this computer ────────────────

const SHOP = join(import.meta.dirname, '../../examples/lantern-shop');
const repair = (id: HarnessId, model: string): Job[] => {
  const plan = buildPlan({ objective: 'One test fails. Correct price.js with the smallest change, so that ten lanterns already get the lower price.', constraints: [], acceptance: [], inputs: [], strategy: 'competing', mode: 'live', template: 'change', seed: 7, workspace: SHOP, gateFinal: false, crew: [id], testCommand: ['node', '--test'] });
  return [{ title: `Repair with ${TOOLS[id].label}`, mode: 'live', strategy: 'competing', tasks: plan.tasks, workspace: SHOP, harnesses: { [id]: { source: 'local', model } }, grade: (_, m) => m.outcome === 'tested' }];
};

// ── Suites ───────────────────────────────────────────────────────────────

const times = (a: number, b: number): string => (a / b).toFixed(1);
const by = (r: ConditionResult[], id: string) => r.find((c) => c.id === id)!;
const speed = (r: ConditionResult[]): string[] => {
  const [one, small, medium, large] = ['one', 'small', 'medium', 'large'].map((id) => by(r, id));
  const out = [`${medium!.label} finished ${times(one!.wallMs, medium!.wallMs)} times sooner than one agent, with ${medium!.workers} workers. A perfect division would give ${medium!.workers}.`];
  const change = (large!.wallMs - medium!.wallMs) / medium!.wallMs;
  out.push(Math.abs(change) < 0.1 ? `${large!.agents} agents were no faster than ${medium!.agents}: both had ${large!.workers} workers. More agents alone do not add speed.` : `With the same ${large!.workers} workers, ${large!.agents} agents were ${Math.round(Math.abs(change) * 100)}% ${change > 0 ? 'slower' : 'faster'} than ${medium!.agents}. Extra agents add no capacity, so treat this as noise or overhead.`);
  out.push(`Three workers gave ${times(one!.wallMs, small!.wallMs)} times the speed of one.`);
  return out;
};

const sizes = (job: (slices: number) => Job, slices: number): Condition[] => [
  { id: 'one', label: 'One agent', note: 'One after another', agents: 1, workers: 1, jobs: () => [job(slices)] },
  { id: 'small', label: 'Small swarm', note: '3 workers', agents: 8, workers: 3, jobs: () => [job(slices)] },
  { id: 'medium', label: 'Medium swarm', note: '6 workers', agents: 24, workers: 6, jobs: () => [job(slices)] },
  { id: 'large', label: 'Large swarm', note: '6 workers', agents: 300, workers: 6, jobs: () => [job(slices)] },
];

export const SUITES: Suite[] = [
  { id: 'scheduler', title: 'Does a larger colony work faster?', mode: 'simulation', summary: '60 scripted pieces of work, some of which crash once. Measures the scheduler alone.', measures: 'Speed, retries and overhead', repeats: 3, about: 'Under a minute', conditions: sizes(scripted, 60), findings: speed },
  { id: 'failures', title: 'What do crashes cost?', mode: 'simulation', summary: 'The same 60 scripted pieces with six workers, while none, a tenth or a third of them crash.', measures: 'Lost time, retries and finished missions', repeats: 3, about: 'Under a minute',
    conditions: [['none', 'No crashes', 0, 1], ['tenth', 'A tenth crashes once', 0.1, 1], ['third', 'A third crashes once', 0.33, 1], ['twice', 'A third crashes twice', 0.33, 2]].map(([id, label, share, times]) => ({ id: id as string, label: label as string, note: '6 workers, up to 3 attempts', agents: 24, workers: 6, jobs: () => [scripted(share as number, times as number)] })),
    findings: (r) => { const none = by(r, 'none'); return [...r.slice(1).map((c) => `${c.label}: ${Math.round((c.retries / c.jobs) * 10) / 10} retries, ${Math.round(((c.wallMs - none.wallMs) / none.wallMs) * 100)}% more time.`), r.every((c) => c.completed === c.jobs) ? 'Every mission was still completed. A retry waits a moment first, and that pause is part of the extra time.' : `${r.reduce((s, c) => s + c.jobs - c.completed, 0)} missions were not completed.`]; } },
  { id: 'primes', title: 'Does dividing real work help?', mode: 'deterministic', summary: `Counts the primes below ${PRIME_LIMIT.toLocaleString('en-US')} and compares with the published answer.`, measures: 'Speed with real processor work', repeats: 3, about: 'Under a minute',
    conditions: [{ id: 'baseline', label: 'No division', note: 'The whole job as one task', agents: 1, workers: 1, jobs: () => [primes(1)] }, ...sizes(primes, 24)],
    findings: (r) => { const b = by(r, 'baseline'); const o = by(r, 'one'); const cost = Math.round(((o.wallMs - b.wallMs) / b.wallMs) * 100); return [...speed(r), cost > 2 ? `Dividing the job without extra workers took ${cost}% longer. That is the cost of coordination.` : 'Dividing the job without extra workers made no measurable difference.']; } },
  { id: 'packing', title: 'Do competing agents find better answers?', mode: 'deterministic', summary: 'Ten packing problems with known best answers, solved by one, two, three or four methods.', measures: 'How often the best answer is found', repeats: 1, about: 'A few seconds',
    conditions: [
      { id: 'single', label: 'One method', note: 'Densest first', agents: 4, workers: 4, jobs: () => packs(['densest first']) },
      { id: 'two', label: 'Two methods', note: 'Adds most valuable first', agents: 8, workers: 4, jobs: () => packs(['densest first', 'most valuable first']) },
      { id: 'three', label: 'Three methods', note: 'Adds shuffle and improve', agents: 8, workers: 4, jobs: () => packs(['densest first', 'most valuable first', 'shuffle and improve']) },
      { id: 'exact', label: 'One exact method', note: 'Tries every combination', agents: 4, workers: 4, jobs: () => packs(['every combination']) },
    ],
    findings: (r) => { const [a, , c, x] = r; return [`One simple method found the best answer in ${a!.correct} of ${a!.jobs} problems. Three competing methods found it in ${c!.correct}.`, `One exact method alone found all ${x!.correct}, with ${times(c!.tasks, x!.tasks)} times fewer tasks than the competition. The right method beats a larger team where one exists.`]; } },
  { id: 'reading', title: 'Does a swarm read better than one model call?', mode: 'live', summary: 'Five questions about two short documents, graded against known answers. Uses your local model.', measures: 'Correct answers, model calls and tokens', repeats: 1, about: 'Several minutes of model time',
    conditions: [
      { id: 'single', label: 'One model call', note: 'Baseline', agents: 1, workers: 1, jobs: () => questions('direct') },
      { id: 'sequential', label: 'One agent, in steps', note: 'Notes, draft, review, final version', agents: 1, workers: 1, jobs: () => questions('pipeline') },
      { id: 'swarm', label: 'Small swarm', note: 'Reads in parts, checks quotes', agents: 12, workers: 4, jobs: () => questions('map_reduce') },
    ],
    findings: (r) => {
      const [one, seq, swarm] = r as [ConditionResult, ConditionResult, ConditionResult];
      return [`Correct answers: one call ${one.correct} of ${one.jobs}, one agent in steps ${seq.correct}, small swarm ${swarm.correct}.`, `The swarm used ${times(swarm.modelCalls, one.modelCalls)} times as many model calls and ${times(swarm.tokens, one.tokens)} times as many tokens as one call, and took ${times(swarm.wallMs, one.wallMs)} times as long.`,
        swarm.correct <= one.correct ? 'For short documents that fit into one call, the swarm did not answer better. Its advantage is that every quote was checked against the source.' : 'The swarm answered more questions correctly. With five questions this is an indication, not proof.'];
    } },
  { id: 'coding', title: 'Which coding tool repairs a small mistake?', mode: 'live', summary: 'Every tool that is turned on and uses the model of HIVE gets the sample project with one failing test. Accounts are never used here.', measures: 'Whether all tests pass, time and tokens', repeats: 1, about: 'Several minutes for each tool',
    conditions: HARNESS_IDS.map((id) => ({ id, label: TOOLS[id].label, note: 'Up to 3 attempts in 15 minutes', agents: 8, workers: 2, tool: id, jobs: () => [] })),
    findings: (r) => [...r.map((c) => `${c.label}: ${c.correct ? 'all tests pass' : 'no working change'} after ${c.toolRuns} ${c.toolRuns === 1 ? 'run' : 'runs'} and ${Math.max(1, Math.round(c.wallMs / 60_000))} min.`), 'One small mistake and one model on this computer. This says little about larger work or other models.'] },
];

const median = (v: number[]): number => { const s = [...v].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2 : 0; };

/** Runs comparisons in a separate engine in memory, with the real scheduler. The owner's colony and journal stay as they are. */
export class Lab {
  private readonly main: Engine;
  /** How long one coding tool may try. A small model can otherwise think for hours. */
  toolLimitMs = 15 * 60_000;
  private active: { id: string; cancelled: boolean; engine: Engine | null } | null = null;
  constructor(main: Engine) {
    this.main = main;
    main.db.run("UPDATE experiments SET state = 'failed', error = 'HIVE stopped during this experiment.', finished_at = ? WHERE state = 'running'", Date.now());
  }

  suites(): SuiteInfo[] { return SUITES.map(({ conditions, findings: _f, ...s }) => ({ ...s, conditions: conditions.map(({ jobs: _j, ...c }) => c) })); }
  list(): Experiment[] {
    return this.main.db.all('SELECT * FROM experiments ORDER BY created_at DESC LIMIT 50').map((r) => ({ id: r.id, suite: r.suite, title: r.title, state: r.state, error: r.error, createdAt: r.created_at, finishedAt: r.finished_at, ...JSON.parse(r.config), ...JSON.parse(r.results) }));
  }

  async start(suiteId: string, repeats?: number): Promise<Experiment> {
    const suite = SUITES.find((s) => s.id === suiteId);
    if (!suite) throw new HiveError('invalid_input', 'This experiment does not exist.');
    const usable = suite.conditions.filter((c) => !c.tool || (this.main.settings.harnesses[c.tool].enabled && this.main.settings.harnesses[c.tool].source === 'local'));
    if (!usable.length) throw new HiveError('invalid_state', 'Turn on a coding tool in Settings first, with the model of HIVE.');
    if (this.active) throw new HiveError('invalid_state', 'Another experiment is running.');
    if (this.main.halted) throw new HiveError('invalid_state', 'The emergency stop is on. Release it first.');
    if (this.main.runtime().activeWorkers) throw new HiveError('invalid_state', 'A mission is running and would distort the measurement. Pause it or wait until it has finished.');
    const active = { id: newId('exp'), cancelled: false, engine: null as Engine | null };
    this.active = active;
    try {
      let model: string | null = null;
      if (suite.mode === 'live') {
        const health = await this.main.provider().health();
        const chat = health.models.filter((m) => m.chat);
        model = this.main.settings.defaultModel || chat[0]?.name || null;
        if (!health.ok || !model) throw new HiveError('provider_unavailable', health.ok ? 'No chat model is installed.' : health.detail);
      }
      const config = { mode: this.main.provider().id === 'fixture' && model ? 'simulation' : suite.mode, model, repeats: Math.max(1, Math.min(5, repeats ?? suite.repeats)) };
      this.main.db.run("INSERT INTO experiments VALUES (?, ?, ?, 'running', ?, ?, NULL, ?, NULL)", active.id, suite.id, suite.title, JSON.stringify(config), JSON.stringify({ results: [], findings: [], progress: 0 }), Date.now());
      this.main.db.event('experiment.started', {}, { id: active.id, title: suite.title });
      this.main.holdFor('The laboratory is measuring. Missions wait until it has finished.');
      void this.run({ ...suite, conditions: usable }, config.repeats, model, active);
    } catch (error) { this.active = null; throw error; }
    return this.list().find((e) => e.id === active.id)!;
  }

  cancel(): void {
    if (!this.active) throw new HiveError('invalid_state', 'No experiment is running.');
    this.active.cancelled = true;
    this.active.engine?.cancelAll();
  }

  get running(): boolean { return this.active !== null; }

  private async run(suite: Suite, repeats: number, model: string | null, active: NonNullable<Lab['active']>): Promise<void> {
    const results: ConditionResult[] = suite.conditions.map((c) => ({ id: c.id, label: c.label, note: c.note, agents: c.agents, workers: c.workers, jobs: 0, completed: 0, correct: 0, wallMs: 0, minMs: 0, maxMs: 0, idleMs: 0, tasks: 0, retries: 0, messages: 0, modelCalls: 0, toolRuns: 0, tokens: 0, cpuMs: 0, peakWorkers: 0, peakModel: 0, runs: [] }));
    const save = (state: string, error: string | null, findings: string[], progress: number) => {
      this.main.db.run('UPDATE experiments SET state = ?, error = ?, results = ?, finished_at = ? WHERE id = ?', state, error, JSON.stringify({ results, findings, progress }), state === 'running' ? null : Date.now(), active.id);
      this.main.db.event(state === 'running' ? 'experiment.progress' : 'experiment.ended', {}, { id: active.id, title: suite.title, state, progress });
    };
    let state = 'completed';
    let error: string | null = null;
    try {
      const total = repeats * suite.conditions.length;
      let done = 0;
      for (let round = 0; round < repeats; round++) {
        // The order turns with every round, so that warm-up and heat do not favour one condition.
        for (let i = 0; i < suite.conditions.length; i++) {
          const index = (i + round) % suite.conditions.length;
          if (active.cancelled) throw new HiveError('cancelled', 'You stopped this experiment.');
          await this.condition(suite.conditions[index]!, results[index]!, model, active);
          if (active.cancelled) throw new HiveError('cancelled', 'You stopped this experiment.');
          save('running', null, [], ++done / total);
        }
      }
    } catch (e) {
      const failure = asHiveError(e);
      state = failure.code === 'cancelled' ? 'cancelled' : 'failed';
      error = failure.message;
    }
    try { save(state, error, state === 'completed' ? suite.findings(results) : [], 1); } catch { /* HIVE is closing */ }
    this.active = null;
    this.main.holdFor(null);
  }

  private async condition(c: Condition, into: ConditionResult, model: string | null, active: NonNullable<Lab['active']>): Promise<void> {
    const main = this.main.settings;
    const engine = new Engine(new Db(':memory:'), model ? { provider: this.main.provider() } : {});
    engine.saveSettings({ ...main, colonySize: Math.max(10, c.agents), maxWorkers: c.workers, lowPower: false, maxModelSlots: main.lowPower ? 1 : main.maxModelSlots });
    active.engine = engine;
    try {
      const budget: Partial<Budget> = { maxAgents: c.agents, maxParallel: c.workers, maxTasks: 400, maxRetries: 200, maxModelCalls: 60, maxHarnessRuns: 3, maxMessages: 20_000, ...(c.tool ? { maxDurationMs: this.toolLimitMs } : {}) };
      const run: LabRun = { wallMs: 0, correct: 0, completed: 0, jobs: 0 };
      for (const job of c.tool ? repair(c.tool, main.harnesses[c.tool].model || model!) : c.jobs()) {
        const cpu = process.cpuUsage();
        const from = performance.now();
        const m = await engine.finished(engine.launch({ title: job.title, objective: job.objective ?? job.title, tasks: job.tasks, mode: job.mode, strategy: job.strategy, inputs: job.inputs ?? [], budget, model, workspace: job.workspace ?? null, harnesses: job.harnesses ?? {} }).id, true);
        const wall = performance.now() - from;
        const used = process.cpuUsage(cpu);
        if (active.cancelled) return;
        // Using up a limit is a result: this way of working did not solve the problem. Any other pause ends the experiment with its reason.
        if (m.state === 'paused' && !(m.error && [overBudget(m, 'harness'), overBudget(m, 'model')].includes(m.error))) throw new HiveError('invalid_state', m.error ?? 'The mission was paused.');
        run.wallMs += wall; run.jobs++;
        if (m.state === 'completed') run.completed++;
        if (job.grade(engine, m)) run.correct++;
        into.idleMs += Math.max(0, wall - covered(engine, m.id));
        into.tasks += m.usage.retries + engine.store.tasks(m.id).length; into.retries += m.usage.retries; into.messages += m.usage.messages;
        into.modelCalls += m.usage.modelCalls; into.toolRuns! += m.usage.harnessRuns; into.tokens += m.usage.promptTokens + m.usage.completionTokens + m.usage.harnessTokens;
        into.cpuMs += (used.user + used.system) / 1000;
      }
      into.runs.push(run);
      into.jobs += run.jobs; into.correct += run.correct; into.completed += run.completed;
      const walls = into.runs.map((r) => r.wallMs);
      into.wallMs = median(walls); into.minMs = Math.min(...walls); into.maxMs = Math.max(...walls);
      into.peakWorkers = Math.max(into.peakWorkers, engine.peak.workers); into.peakModel = Math.max(into.peakModel, engine.peak.model);
    } finally {
      active.engine = null;
      await engine.close();
      engine.db.close();
    }
  }

  async close(): Promise<void> {
    if (!this.active) return;
    this.cancel();
    for (let i = 0; i < 100 && this.active; i++) await new Promise((r) => setTimeout(r, 20));
  }
}

/** Time in which at least one task was running. The rest of the wall time is coordination. */
function covered(engine: Engine, missionId: string): number {
  const spans = engine.db.all<{ a: number; b: number }>('SELECT a.started_at AS a, a.finished_at AS b FROM attempts a JOIN tasks t ON t.id = a.task_id WHERE t.mission_id = ? AND a.finished_at IS NOT NULL ORDER BY a.started_at', missionId);
  let sum = 0;
  let end = -Infinity;
  for (const { a, b } of spans) { sum += Math.max(0, b - Math.max(a, end)); end = Math.max(end, b); }
  return sum;
}
