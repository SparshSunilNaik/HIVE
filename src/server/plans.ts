import type { CheckSpec, HarnessId, MissionInput, MissionMode, OutputSchemaId, RoleId, StrategyId, TaskSpec } from '../shared/contracts.ts';
import { hash32, rng } from '../shared/random.ts';
import { ROLES } from '../shared/roles.ts';
import { arithmeticIn } from '../tools/calc.ts';
import { parseCsv } from '../tools/csv.ts';
import { listFiles } from '../tools/files.ts';
import { canSolveExactly, readProblem } from '../tools/packing.ts';
import { HiveError } from './errors.ts';

export interface PlanRequest {
  objective: string;
  constraints: string[];
  acceptance: string[];
  inputs: MissionInput[];
  workspace: string | null;
  strategy: StrategyId;
  mode: MissionMode;
  template: string | null;
  seed: number;
  gateFinal: boolean;
  crew?: HarnessId[];
  reviewer?: HarnessId | 'model' | null;
  testCommand?: string[] | null;
  roleTools?: Partial<Record<RoleId, HarnessId>>;
}

export interface Plan { strategy: StrategyId; mode: MissionMode; tasks: TaskSpec[]; note: string }

/** A task list that a model proposed. It may only choose these fields: never tools, checks or permissions. */
export interface ModelPlan { tasks: { id: string; title: string; role: RoleId; instructions: string; depends_on: string[] }[] }

const MODEL_TIMEOUT = 240_000;
const TOOL_TIMEOUT = 60_000;
/** Replaced by the limit in the settings of the tool. */
const HARNESS_TIMEOUT = 10 * 60_000;

type Extra = Partial<Omit<TaskSpec, 'key' | 'title' | 'role' | 'executor'>>;

const model = (key: string, title: string, role: RoleId, description: string, dependsOn: string[], extra: Extra = {}): TaskSpec => ({
  key, title, role, description, dependsOn, executor: 'model', output: 'text', expected: 'A short text in Markdown',
  checks: [{ kind: 'min_chars', value: 40 }], priority: 5, maxAttempts: 3, timeoutMs: MODEL_TIMEOUT, ...extra,
});
const tool = (key: string, title: string, role: RoleId, name: string, args: Record<string, unknown>, dependsOn: string[], extra: Extra = {}): TaskSpec => ({
  key, title, role, description: title, dependsOn, executor: 'tool', tool: { name, args }, output: 'data', expected: 'Structured data',
  checks: [], priority: 5, maxAttempts: 2, timeoutMs: TOOL_TIMEOUT, ...extra,
});
const harness = (key: string, title: string, role: RoleId, id: HarnessId, access: 'read' | 'write', description: string, dependsOn: string[], extra: Extra = {}): TaskSpec => ({
  key, title, role, description, dependsOn, executor: 'harness', harness: { id, access }, output: 'text', expected: 'A result', checks: [], priority: 5, maxAttempts: 2, timeoutMs: HARNESS_TIMEOUT, ...extra,
});
const command = (key: string, title: string, words: string[] | null, dependsOn: string[], extra: Extra = {}): TaskSpec => ({
  key, title, role: 'verifier', description: title, dependsOn, executor: 'command', command: words, output: 'data', expected: 'What happened in a fresh copy', checks: [], priority: 7, maxAttempts: 2, timeoutMs: 10 * 60_000, ...extra,
});
const file = (dependsOn: string[]): TaskSpec => ({
  key: 'file', title: 'File the deliverable', role: 'archivist', description: 'Add the record of what was checked, then store the finished document.',
  dependsOn, executor: 'system', output: 'text', expected: 'The final document with its evidence record', checks: [{ kind: 'min_chars', value: 1 }], priority: 9, maxAttempts: 2, timeoutMs: 15_000,
});

/** Splits a text at paragraph or sentence ends. The parts cover it exactly once. */
export function splitText(text: string, size: number): [number, number][] {
  const parts: [number, number][] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + size);
    if (end < text.length) {
      const window = text.slice(start + Math.floor(size / 2), end);
      const at = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('. '), window.lastIndexOf('\n'));
      if (at > 0) end = start + Math.floor(size / 2) + at + 1;
    }
    parts.push([start, end]);
    start = end;
  }
  return parts;
}

/** Turns acceptance lines into checks that code can do. The rest is left for a reviewer. */
export function acceptanceChecks(acceptance: string[]): { checks: CheckSpec[]; judged: string[] } {
  const checks: CheckSpec[] = [];
  const judged: string[] = [];
  for (const line of acceptance) {
    const mention = /^must mention:?\s+(.{1,100})$/i.exec(line);
    const words = /^at most (\d{2,5}) words$/i.exec(line);
    if (mention) checks.push({ kind: 'must_mention', value: mention[1]!.trim() });
    else if (words) checks.push({ kind: 'max_words', value: Number(words[1]) });
    else judged.push(line);
  }
  return { checks, judged };
}

/** The checks of a final text. A short word limit must not collide with the minimum length. */
const textChecks = (checks: CheckSpec[]): CheckSpec[] => {
  const words = Math.min(...checks.flatMap((c) => (c.kind === 'max_words' ? [c.value] : [])));
  return [{ kind: 'min_chars', value: Math.min(80, words * 2) }, ...checks];
};

/** A cautious suggestion. Small questions get one agent, not a swarm. */
export function suggestStrategy(objective: string, inputs: MissionInput[]): StrategyId {
  if (arithmeticIn(objective)) return 'direct';
  const size = inputs.reduce((s, i) => s + i.text.length, 0);
  if (size > 60_000) return 'hierarchical';
  if (size > 5000 || inputs.length > 1) return 'map_reduce';
  const words = objective.trim().split(/\s+/).length;
  if (words <= 12 && !/\b(compare|plan|design|evaluate|versus|vs)\b/i.test(objective)) return 'direct';
  if (/\b(compare|versus|vs\.?|which is better|alternatives|options)\b/i.test(objective)) return 'competing';
  return words > 35 ? 'planner_executor_verifier' : 'pipeline';
}

const finalReview = (after: string, request: PlanRequest, judged: string[], extraDeps: string[] = []): TaskSpec => model(
  'accept', judged.length ? 'Check the acceptance criteria' : 'Check the result against the objective', 'verifier',
  `Decide whether the result answers the objective${judged.length ? ' and meets every criterion' : ''}.${judged.length ? `\nCriteria:\n${judged.map((c) => `- ${c}`).join('\n')}` : ''}`,
  [after, ...extraDeps], { output: 'critique', expected: 'A verdict with the problems found', checks: [], verifies: after, priority: 7 });

/** Documents: extract in parallel, check every quote with code, then write with citations. */
function documents(request: PlanRequest, grouped: boolean): TaskSpec[] {
  if (!request.inputs.length) throw new HiveError('invalid_plan', 'This strategy divides supplied text between agents. Add at least one document, or choose another strategy.');
  const names = request.inputs.map((i) => i.name);
  const total = request.inputs.reduce((s, i) => s + i.text.length, 0);
  // A part never exceeds what a reader can see. Longer documents get more readers, not less attention.
  const size = Math.min(ROLES.researcher.contextChars - 500, Math.max(5000, Math.ceil(total / 24)));
  const parts = request.inputs.flatMap((i) => splitText(i.text, size).map(([start, end]) => ({ input: i.name, start, end })));
  const { checks, judged } = acceptanceChecks(request.acceptance);
  const many = new Map<string, number>();
  for (const p of parts) many.set(p.input, (many.get(p.input) ?? 0) + 1);
  const count = new Map<string, number>();
  const tasks: TaskSpec[] = [
    tool('split', 'Hand out the reading', 'coordinator', 'check_split', { parts }, [], { inputs: names, description: 'Confirm that the parts cover every document exactly once.', checks: [{ kind: 'tool_verdict' }], priority: 9 }),
  ];
  const readers = parts.map((p, i) => {
    const n = (count.get(p.input) ?? 0) + 1;
    count.set(p.input, n);
    const key = `read-${i + 1}`;
    tasks.push(model(key, `Read ${p.input}${many.get(p.input)! > 1 ? `, part ${n}` : ''}`, 'researcher',
      `Find up to 6 facts in this text that help with the objective. For each one give a claim in your own words and a quote. Copy the quote exactly, character for character, from the text. Return an empty list when nothing is relevant.`,
      ['split'], { inputs: [p.input], range: [p.start, p.end], output: 'findings', expected: 'Claims with exact quotes', checks: [{ kind: 'quotes_in_source' }], optional: parts.length > 1 }));
    return key;
  });
  tasks.push(tool('evidence', 'Check every quote against its source', 'verifier', 'number_evidence', {}, readers, { inputs: names, checks: [{ kind: 'tool_verdict' }], priority: 8 }));
  const leads: string[] = [];
  if (grouped) {
    for (let g = 0; g * 4 < readers.length; g++) {
      const key = `lead-${g + 1}`;
      leads.push(key);
      tasks.push(model(key, `Summarise reading group ${g + 1}`, 'analyst', 'Combine the findings of your group into a short summary. Point out where they disagree.', readers.slice(g * 4, g * 4 + 4), { priority: 6 }));
    }
  } else {
    leads.push('weigh');
    tasks.push(model('weigh', 'Weigh the evidence', 'analyst', 'Say what the evidence shows about the objective, where it conflicts and what is missing. Refer to evidence by its number, such as [F1].', ['evidence'], { priority: 6 }));
  }
  tasks.push(
    model('write', 'Write the answer', 'synthesizer', 'Write the answer to the objective for the reader. After every statement that rests on evidence, cite it by number, such as [F1]. Use only numbers from the evidence list. Use short sections.', ['evidence', ...leads], { checks: textChecks(checks), gate: request.gateFinal, priority: 7 }),
    tool('citations', 'Check the citations', 'verifier', 'check_citations', {}, ['evidence', 'write'], { verifies: 'write', priority: 8 }),
  );
  const ends = ['write', 'evidence', 'citations'];
  if (judged.length) { tasks.push(finalReview('write', request, judged)); ends.push('accept'); }
  tasks.push(file(ends));
  return tasks;
}

function table(request: PlanRequest): TaskSpec[] {
  const source = request.inputs[0];
  if (!source) throw new HiveError('invalid_plan', 'Add a CSV table first.');
  const rows = parseCsv(source.text);
  if (rows.length < 2) throw new HiveError('invalid_plan', 'The table needs a header row and at least one data row.');
  const n = rows.length - 1;
  const size = Math.max(25, Math.ceil(n / 12));
  const tasks: TaskSpec[] = [];
  const parts: string[] = [];
  for (let from = 0; from < n; from += size) {
    const key = `measure-${parts.length + 1}`;
    parts.push(key);
    tasks.push(tool(key, `Measure rows ${from + 1} to ${Math.min(n, from + size)}`, 'analyst', 'csv_profile', { input: source.name, from, to: Math.min(n, from + size) }, [], { inputs: [source.name] }));
  }
  tasks.push(
    tool('combine', 'Combine the measurements', 'analyst', 'csv_merge', {}, parts, { priority: 6 }),
    tool('recheck', 'Measure the whole table again', 'verifier', 'csv_recompute', { input: source.name }, ['combine'], { inputs: [source.name], checks: [{ kind: 'tool_verdict' }], priority: 7 }),
    tool('write', 'Write the summary', 'synthesizer', 'csv_report', {}, ['combine', 'recheck'], { output: 'text', gate: request.gateFinal, priority: 7 }),
    file(['write', 'recheck']));
  return tasks;
}

function packing(request: PlanRequest): TaskSpec[] {
  const source = request.inputs[0];
  if (!source) throw new HiveError('invalid_plan', 'Add the packing problem first.');
  const problem = readProblem(source.text);
  const methods = ['densest first', 'most valuable first', 'shuffle and improve', ...(canSolveExactly(problem) ? ['every combination'] : [])];
  return [
    ...methods.map((method, i) => tool(`solve-${i + 1}`, `Solve it: ${method}`, 'developer', 'pack_solve', { input: source.name, method, seed: request.seed }, [], { inputs: [source.name] })),
    tool('judge', 'Check and rank every solution', 'verifier', 'pack_judge', { input: source.name }, methods.map((_, i) => `solve-${i + 1}`), { inputs: [source.name], checks: [{ kind: 'tool_verdict' }], priority: 7 }),
    tool('write', 'Write up the winner', 'synthesizer', 'pack_report', {}, ['judge'], { output: 'text', gate: request.gateFinal, priority: 7 }),
    file(['write', 'judge']),
  ];
}

function folder(request: PlanRequest): TaskSpec[] {
  if (!request.workspace) throw new HiveError('invalid_plan', 'Choose the folder to survey first.');
  const sizes = new Map<string, number>();
  for (const f of listFiles(request.workspace).files) sizes.set(f.top, (sizes.get(f.top) ?? 0) + 1);
  if (!sizes.size) throw new HiveError('invalid_plan', 'HIVE found no readable files in this folder.');
  // Largest first, each into the lightest group.
  const groups = Array.from({ length: Math.min(10, sizes.size) }, () => ({ n: 0, parts: [] as string[] }));
  for (const [part, n] of [...sizes].sort((a, b) => b[1] - a[1])) {
    const g = groups.reduce((a, b) => (b.n < a.n ? b : a));
    g.n += n; g.parts.push(part);
  }
  const keys = groups.map((_, i) => `survey-${i + 1}`);
  return [
    ...groups.map((g, i) => tool(keys[i]!, `Survey ${g.parts.length > 2 ? `${g.parts.length} parts` : g.parts.join(' and ')}`.slice(0, 80), 'researcher', 'folder_measure', { parts: g.parts.map((p) => p.slice(0, 300)) }, [])),
    tool('combine', 'Combine the counts', 'analyst', 'folder_merge', {}, keys, { priority: 6 }),
    tool('recount', 'Count the whole folder again', 'verifier', 'folder_recount', {}, ['combine'], { checks: [{ kind: 'tool_verdict' }], priority: 7 }),
    tool('write', 'Write the survey', 'synthesizer', 'folder_report', {}, ['combine'], { output: 'text', gate: request.gateFinal, priority: 7 }),
    file(['write', 'recount']),
  ];
}

/** Coding tools change copies of a project. Code tries each change, and picks one. The original is never touched. */
function change(request: PlanRequest): TaskSpec[] {
  if (!request.workspace) throw new HiveError('invalid_plan', 'Choose the project folder first.');
  const crew = request.crew ?? [];
  if (!crew.length) throw new HiveError('invalid_plan', 'Choose at least one coding tool for this work.');
  const tests = request.testCommand ?? null;
  const several = crew.length > 1;
  const rules = request.acceptance.length ? `\nIt is good when:\n${request.acceptance.map((a) => `- ${a}`).join('\n')}` : '';
  const tasks: TaskSpec[] = tests ? [command('before', 'Run the tests before any change', tests, [], { optional: true, trial: true, priority: 9 })] : [];
  const start = tasks.map((t) => t.key);
  // A single change goes back to its author when the reviewer rejects it. Among several, only the chosen one is reviewed.
  const review = (dependsOn: string[], verifies: string): TaskSpec => {
    const about = `Read the change as a careful colleague. Does it reach the objective, and does it break anything? Judge only this change.${rules}`;
    const extra: Extra = { output: 'critique', expected: 'A verdict with the problems found', checks: [], verifies, priority: 7 };
    return request.reviewer === 'model' ? model('review', 'Review the change', 'critic', about, dependsOn, extra) : harness('review', 'Review the change', 'critic', request.reviewer!, 'read', about, dependsOn, extra);
  };
  crew.forEach((id, i) => {
    const n = several ? ` ${i + 1}` : '';
    const reads = !several && request.reviewer ? [review([`propose-1`, 'try-1'], 'propose-1')] : [];
    tasks.push(
      harness(`propose-${i + 1}`, `Propose a change${n}`, 'developer', id, 'write', `Change the project so that it reaches the objective.${rules}`, start, { output: 'patch', expected: 'A change to the files, as a patch', optional: several }),
      command(`try-${i + 1}`, tests ? `Test the change${n}` : `Fit the change${n} to the project`, tests, [`propose-${i + 1}`], { verifies: `propose-${i + 1}`, trial: true, optional: several }), ...reads);
  });
  const tries = [...crew.flatMap((_, i) => [`propose-${i + 1}`, `try-${i + 1}`]), ...(!several && request.reviewer ? ['review'] : [])];
  tasks.push(tool('pick', several ? 'Pick the best change' : 'Accept or reject the change', 'verifier', 'pick_change', { tested: !!tests }, [...start, ...tries], { priority: 8, checks: [{ kind: 'tool_verdict' }] }));
  const ends = ['pick'];
  if (request.reviewer) {
    if (several) tasks.push(review(['pick'], 'pick'));
    ends.push('review');
  }
  tasks.push(tool('write', 'Describe the change', 'synthesizer', 'change_report', {}, [...start, 'pick'], { output: 'text', gate: request.gateFinal, priority: 7 }), file(['write', ...ends]));
  return tasks;
}

const LOOK_FOR = [
  ['wrong behaviour', 'Look for mistakes that make the program do the wrong thing: wrong conditions, missing cases, broken error handling.'],
  ['security and safety', 'Look for ways in which bad input, wrong permissions or a crash could harm the user or their data.'],
  ['gaps in the tests and documentation', 'Look for important behaviour without a test, and for documentation that contradicts the code.'],
] as const;

/** Coding tools read a copy of a project. Code checks every line that they quote. */
function inspect(request: PlanRequest): TaskSpec[] {
  if (!request.workspace) throw new HiveError('invalid_plan', 'Choose the project folder first.');
  const crew = request.crew ?? [];
  if (!crew.length) throw new HiveError('invalid_plan', 'Choose at least one coding tool for this work.');
  const keys = LOOK_FOR.map((_, i) => `look-${i + 1}`);
  return [
    ...LOOK_FOR.map(([name, about], i) => harness(keys[i]!, `Look for ${name}`, 'researcher', crew[i % crew.length]!, 'read', `Read this project. ${about} Report at most 8 problems, the most important first. Quote one line of the file for each, exactly as it is written. Report only what you have seen in the files.`, [], { output: 'observations', expected: 'Problems with the file and an exact quote', optional: true })),
    tool('check', 'Look up every quoted line', 'verifier', 'check_observations', {}, keys, { priority: 8, checks: [{ kind: 'tool_verdict' }] }),
    tool('write', 'Write the report', 'synthesizer', 'project_report', {}, ['check'], { output: 'text', gate: request.gateFinal, priority: 7 }),
    file(['write', 'check']),
  ];
}

/** Hands the tasks of some roles to external tools. They get the same text as the model, and no files. */
export function assignTools(tasks: TaskSpec[], roles: Partial<Record<RoleId, HarnessId>>): TaskSpec[] {
  return tasks.map((t) => { const id = t.executor === 'model' ? roles[t.role] : undefined; return id ? { ...t, executor: 'harness', harness: { id, access: 'none' }, maxAttempts: Math.min(2, t.maxAttempts), timeoutMs: HARNESS_TIMEOUT } : t; });
}

function direct(request: PlanRequest): Plan {
  const expression = arithmeticIn(request.objective);
  const inputs = request.inputs.map((i) => i.name);
  if (expression) {
    return { strategy: 'direct', mode: 'deterministic', note: 'This is arithmetic, so one agent computes it exactly. No model is needed.', tasks: [
      tool('solve', 'Work it out', 'analyst', 'calculate', { expression }, [], { output: 'text', checks: [{ kind: 'tool_verdict' }], gate: request.gateFinal }), file(['solve']),
    ] };
  }
  const { checks, judged } = acceptanceChecks(request.acceptance);
  const tasks = [model('solve', 'Answer the objective', 'analyst', 'Answer the objective directly and briefly.', [], { inputs, checks: [{ kind: 'min_chars', value: 1 }, ...checks], gate: request.gateFinal })];
  if (judged.length) tasks.push(finalReview('solve', request, judged));
  tasks.push(file(tasks.map((t) => t.key)));
  return { strategy: 'direct', mode: 'live', note: 'A small question needs one agent, not a swarm.', tasks };
}

function pipeline(request: PlanRequest): TaskSpec[] {
  const inputs = request.inputs.map((i) => i.name);
  const { checks, judged } = acceptanceChecks(request.acceptance);
  return [
    model('gather', 'Set out what is known', 'researcher', `List the facts, requirements and unknowns that matter for the objective.${inputs.length ? ' Take the facts from the supplied material.' : ' No sources were supplied, so mark anything you recall as unconfirmed.'}`, [], { inputs }),
    model('draft', 'Draft a solution', 'developer', 'Propose a concrete answer to the objective, based on the notes.', ['gather']),
    model('review', 'Challenge the draft', 'critic', 'Look for errors, unsupported statements and missed requirements in the draft.', ['gather', 'draft'], { output: 'critique', expected: 'A verdict with the problems found', checks: [], priority: 6 }),
    model('write', 'Write the final version', 'synthesizer', 'Write the final answer. Fix the problems the reviewer found.', ['draft', 'review'], { checks: textChecks(checks), gate: request.gateFinal, priority: 7 }),
    finalReview('write', request, judged),
    file(['write', 'accept']),
  ];
}

const ANGLES = [
  ['the simplest option', 'Favour the approach with the fewest moving parts.'],
  ['the sturdiest option', 'Favour the approach that copes best when something goes wrong.'],
  ['the boldest option', 'Favour an approach the others are likely to overlook.'],
] as const;

function competing(request: PlanRequest): TaskSpec[] {
  const inputs = request.inputs.map((i) => i.name);
  const { checks, judged } = acceptanceChecks(request.acceptance);
  const keys = ANGLES.map((_, i) => `propose-${i + 1}`);
  return [
    ...ANGLES.map(([name, hint], i) => model(keys[i]!, `Propose ${name}`, 'developer', `Propose one answer to the objective. ${hint} State its main weakness. Other agents work on their own proposals: do not guess theirs.`, [], { inputs })),
    model('judge', 'Compare the proposals', 'critic', 'Compare the proposals for the objective. The verdict is "pass" when at least one is workable. List the main weakness of each proposal.', keys, { output: 'critique', expected: 'A verdict with the weaknesses', checks: [], priority: 6 }),
    model('write', 'Write the recommendation', 'synthesizer', 'Recommend one proposal, or a combination. Show how the proposals differ in a short table and explain the choice.', [...keys, 'judge'], { checks: textChecks(checks), gate: request.gateFinal, priority: 7 }),
    finalReview('write', request, judged),
    file(['write', 'accept']),
  ];
}

export function plannedWork(request: PlanRequest, plan: ModelPlan): TaskSpec[] {
  const inputs = request.inputs.map((i) => i.name);
  const { checks, judged } = acceptanceChecks(request.acceptance);
  const tasks: TaskSpec[] = [];
  const reviews: string[] = [];
  const key = (id: string) => `do-${id}`;
  // Someone has to read the documents. Without a researcher, the first tasks do.
  const researched = plan.tasks.some((t) => t.role === 'researcher');
  const reads = (t: ModelPlan['tasks'][number]) => t.role === 'researcher' || (!researched && !t.depends_on.length);
  for (const t of plan.tasks) {
    // A dependent waits for the check of the task it needs, not only for the task.
    const needs = [...new Set(t.depends_on)].flatMap((d) => [key(d), `check-${d}`]);
    tasks.push(model(key(t.id), t.title, t.role, t.instructions, needs, { inputs: reads(t) ? inputs : [] }));
    tasks.push(model(`check-${t.id}`, `Check: ${t.title}`.slice(0, 90), 'verifier', `Decide whether this result does what was asked: ${t.instructions}`, [key(t.id)], { output: 'critique', expected: 'A verdict with the problems found', checks: [], verifies: key(t.id), priority: 6 }));
    reviews.push(`check-${t.id}`);
  }
  tasks.push(
    model('write', 'Write the deliverable', 'synthesizer', 'Combine the results into one answer to the objective. Leave out anything a check rejected, or say that it is disputed.', [...plan.tasks.map((t) => key(t.id)), ...reviews], { checks: textChecks(checks), gate: request.gateFinal, priority: 7 }),
    finalReview('write', request, judged),
    file(['write', 'accept']));
  return tasks;
}

const GENERIC_PLAN: ModelPlan = { tasks: [
  { id: 'facts', title: 'Collect the relevant facts', role: 'researcher', instructions: 'Collect the facts that matter for the objective.', depends_on: [] },
  { id: 'needs', title: 'Set out the requirements', role: 'analyst', instructions: 'List what a good answer must cover.', depends_on: [] },
  { id: 'solution', title: 'Work out an answer', role: 'developer', instructions: 'Propose an answer that covers the requirements.', depends_on: ['facts', 'needs'] },
] };

/** Turns a plan into a rehearsal: the same graph with scripted results and invented durations. */
export function rehearse(tasks: TaskSpec[], seed: number): TaskSpec[] {
  return tasks.map((t): TaskSpec => {
    if (t.executor === 'system') return t;
    const random = rng(seed ^ hash32(t.key));
    const failures = random() < 0.12 ? (['crash'] as const) : random() < 0.08 ? (['bad_output'] as const) : [];
    const { tool: _tool, inputs: _inputs, range: _range, harness: _harness, command: _command, ...rest } = t;
    return {
      ...rest, executor: 'simulated', checks: [], maxAttempts: Math.max(t.maxAttempts, 2), output: t.output === 'text' ? 'text' : 'data',
      sim: { ms: Math.round(1800 + random() * 4200), failures: [...failures], output: `Simulated result of "${t.title}". No model or tool ran.`, ...(['verifier', 'critic'].includes(t.role) ? { verdict: 'pass' as const } : {}) },
    };
  });
}

/** Whether a model has to draft this plan first. */
export const needsModelPlan = (r: PlanRequest): boolean => r.strategy === 'planner_executor_verifier' && r.mode === 'live' && !r.template?.startsWith('demo-') && !SPECIAL[r.template ?? ''];

const SPECIAL: Record<string, { strategy: StrategyId; note: string; live?: true; build: (r: PlanRequest) => TaskSpec[] }> = {
  table: { strategy: 'map_reduce', build: table, note: 'Agents measure parts of the table at the same time. A verifier then measures all of it again in another way.' },
  packing: { strategy: 'competing', build: packing, note: 'Several methods compete. A verifier recomputes every solution before it picks a winner.' },
  change: { strategy: 'competing', live: true, build: change, note: 'Coding tools change private copies of the folder. HIVE tries every change in another fresh copy and picks one. Your folder stays as it is: you decide whether to apply the patch.' },
  inspect: { strategy: 'map_reduce', live: true, build: inspect, note: 'Coding tools read a private copy of the folder. HIVE looks up every line that they quote before it reaches the report.' },
  folder: { strategy: 'map_reduce', build: folder, note: 'Agents read parts of the folder at the same time. A verifier counts it again in one pass.' },
};

const NOTES: Record<StrategyId, string> = {
  direct: 'A small question needs one agent, not a swarm.',
  pipeline: 'Each agent builds on the one before. A critic and a verifier check the work.',
  map_reduce: 'Agents read parts at the same time. Code checks every quote before anyone relies on it.',
  hierarchical: 'Group leads summarise small reading groups, so that long material fits into a model.',
  planner_executor_verifier: 'Every task has its own check. A rejected result is redone once.',
  competing: 'Three agents answer independently, then their answers are compared.',
};

export function buildPlan(request: PlanRequest, modelPlan: ModelPlan | null = null): Plan {
  const special = SPECIAL[request.template ?? ''];
  if (special) {
    const tasks = special.build(request);
    return request.mode === 'simulation'
      ? { strategy: special.strategy, mode: 'simulation', tasks: rehearse(tasks, request.seed), note: special.note }
      : { strategy: special.strategy, mode: special.live ? 'live' : 'deterministic', tasks, note: special.note };
  }
  const strategy = request.strategy;
  let plan: Plan;
  if (strategy === 'direct') plan = direct(request);
  else {
    const padded = request.mode === 'simulation' && !request.inputs.length
      ? { ...request, inputs: [{ name: 'sample material', mediaType: 'text/plain', text: 'Placeholder. '.repeat(3000) }] } : request;
    const tasks = strategy === 'pipeline' ? pipeline(request) : strategy === 'competing' ? competing(request)
      : strategy === 'planner_executor_verifier' ? plannedWork(request, modelPlan ?? GENERIC_PLAN) : documents(padded, strategy === 'hierarchical');
    plan = { strategy, mode: 'live', tasks, note: NOTES[strategy] };
  }
  if (request.mode === 'simulation') return { ...plan, mode: 'simulation', tasks: rehearse(plan.tasks, request.seed) };
  if (request.mode === 'deterministic' && plan.mode === 'live') throw new HiveError('invalid_plan', 'This objective needs a model. Choose live models, or rehearse it as a simulation.');
  return plan;
}

export const outputLabel: Record<OutputSchemaId, string> = { text: 'Text', findings: 'Findings', critique: 'Review', plan: 'Plan', data: 'Data', observations: 'Observations', patch: 'Patch' };
