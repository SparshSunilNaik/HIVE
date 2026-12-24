import type { HarnessId, Mission, Task, Verification } from '../shared/contracts.ts';
import { TOOLS } from '../shared/tools.ts';
import type { Store } from './store.ts';

const MODE: Record<Mission['mode'], string> = {
  simulation: '**Simulation.** Every result in this document is scripted. No model ran.',
  deterministic: 'Made by ordinary code. No model was used.',
  live: 'Written with a language model.',
};
const line = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** Checks of work that is still in use. Not: checks of replaced work, and the shape of a result. */
const inUse = (tasks: Task[], checks: Verification[]): Verification[] => {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  return checks.filter((v) => { const t = byId.get(v.taskId); return t && !t.replacedBy && t.state === 'succeeded' && v.attempt === t.attempt && v.method !== 'structure' && !(t.verifies && byKey.get(t.verifies)?.replacedBy); });
};
/** An opinion that names no result it judges is a comment on a draft. A later task uses it, and then the draft is gone. */
const isComment = (tasks: Task[], v: Verification): boolean => v.method === 'model' && !tasks.find((t) => t.id === v.taskId)?.verifies;
/** The checks that decide what a result is worth. */
export const countingChecks = (tasks: Task[], checks: Verification[]): Verification[] => inUse(tasks, checks).filter((v) => !isComment(tasks, v) && !tasks.find((t) => t.id === v.taskId)?.trial);

/** Assembles the final document. The record at the end comes from stored checks, so a model cannot vouch for itself. */
export function deliverable(store: Store, mission: Mission, taskId: string): string {
  const { db } = store;
  const deps = db.all('SELECT t.*, b.data, a.media_type FROM deps d JOIN tasks t ON t.id = d.needs JOIN artifacts a ON a.id = t.artifact_id JOIN blobs b ON b.sha256 = a.sha256 WHERE d.task_id = ? ORDER BY t.ord', taskId);
  const body = deps.filter((d) => d.role !== 'verifier' && d.role !== 'critic' && d.media_type === 'text/markdown').map((d) => d.data as string).join('\n\n');
  // Only the list that code numbered counts. The same shape in the text of a model is just text.
  const evidence = deps.filter((d) => JSON.parse(d.spec).tool?.name === 'number_evidence').flatMap((d) => { try { const e = JSON.parse(d.data).evidence; return Array.isArray(e) ? e : []; } catch { return []; } }) as { id: string; quote: string; source: string }[];

  const all = store.tasks(mission.id);
  const tasks = new Map(all.map((t) => [t.id, t]));
  const recorded = store.verifications(mission.id);
  const checks = countingChecks(all, recorded);
  const comments = inUse(all, recorded).filter((v) => isComment(all, v));
  const code = checks.filter((v) => v.method === 'objective');
  const opinion = checks.filter((v) => v.method === 'model');
  const scripted = checks.filter((v) => v.method === 'simulated');
  const word = { pass: 'Passed', fail: 'Failed', uncertain: 'Uncertain' } as const;
  // Similar checks of parallel tasks are counted together.
  const grouped = (list: typeof checks): string[] => {
    const by = new Map<string, typeof checks>();
    for (const v of list) by.set(`${v.check}|${v.verdict}`, [...(by.get(`${v.check}|${v.verdict}`) ?? []), v]);
    return [...by.values()].map((g) => `- ${word[g[0]!.verdict]}: ${line(g[0]!.check)}. ${g.length > 1 ? `In ${g.length} tasks.` : line(g[0]!.detail)}`);
  };

  const tools = [...new Set(all.flatMap((t) => (t.harness ? [TOOLS[t.harness.id as HarnessId].label] : [])))].join(' and ');
  const patch = mission.template === 'change';
  const tested = checks.some((v) => v.method === 'objective' && v.verdict === 'pass') && all.some((t) => t.trial && t.verifies && t.command);
  const doubts: string[] = [];
  if (patch) doubts.push(tested ? 'Your test command passed. That shows only what the tests cover, so read the change before you use it.' : 'No test command showed that the change works. Try it before you use it.');
  else if (mission.template === 'inspect') doubts.push('The quoted lines exist in the project. Whether each finding is a real problem is the opinion of a model.');
  else if (mission.mode === 'live') doubts.push(evidence.length ? 'The quotes were found in your documents. The wording and the conclusions around them come from a model and may be wrong.' : 'No sources were checked. Treat statements of fact as unconfirmed.');
  if (!mission.acceptance.length && mission.mode === 'live') doubts.push('You gave no acceptance criteria, so nothing was measured against them.');
  for (const t of tasks.values()) {
    if (t.state === 'failed' && t.optional) doubts.push(`"${t.title}" failed, so its part is missing.`);
    if (t.replacedBy && t.state === 'succeeded' && !t.verifies) doubts.push(`"${t.title}" was rejected once and redone.`);
  }
  for (const cut of db.all("SELECT task_id, data FROM events WHERE mission_id = ? AND type = 'task.context_cut' ORDER BY seq", mission.id)) {
    const t = tasks.get(cut.task_id);
    if (t && !t.replacedBy) doubts.push(`"${line(t.title)}" saw only the beginning of: ${(JSON.parse(cut.data).parts as string[]).map(line).join(', ')}.`);
  }
  for (const v of checks) if (v.verdict !== 'pass') doubts.push(`${line(v.check)}: ${line(v.detail)}`);

  const agents = new Set(db.all('SELECT DISTINCT a.agent_id FROM attempts a JOIN tasks t ON t.id = a.task_id WHERE t.mission_id = ?', mission.id).map((r) => r.agent_id)).size;
  const u = mission.usage;
  return [
    `# ${line(mission.title)}`, `> ${line(mission.objective)}`, tools ? `Made with ${tools}. ${patch ? 'Your project was not changed: this is a proposal.' : 'The tool read a private copy of the project.'}` : MODE[mission.mode], body,
    '---', '## What was checked',
    code.length ? `By code:\n\n${grouped(code).join('\n')}` : '',
    opinion.length ? `By another model, which is an opinion and not proof:\n\n${grouped(opinion).join('\n')}` : '',
    comments.length ? `Comments on drafts, which a later step then used:\n\n${comments.map((v) => `- ${line(v.check)}: ${line(v.detail)}`).join('\n')}` : '',
    scripted.length ? `In the script of this simulation:\n\n${grouped(scripted).join('\n')}` : '',
    !checks.length ? 'Nothing beyond the form of the results.' : '',
    doubts.length ? `## What is not certain\n\n${[...new Set(doubts)].map((d) => `- ${d}`).join('\n')}` : '',
    evidence.length ? `## Evidence\n\n${evidence.map((e) => `- **${e.id}** (${line(e.source)}): "${line(e.quote)}"`).join('\n')}` : '',
    `## How it was made\n\n${tasks.size} tasks, ${agents} agents, ${u.modelCalls} model calls${mission.model ? ` with ${mission.model}` : ''}${u.harnessRuns ? `, ${u.harnessRuns} ${u.harnessRuns === 1 ? 'run' : 'runs'} of ${tools}` : ''}, ${u.retries} retries. ${u.promptTokens + u.completionTokens + u.harnessTokens ? `${(u.promptTokens + u.completionTokens + u.harnessTokens).toLocaleString('en-US')} tokens.` : ''}`.trim(),
  ].filter(Boolean).join('\n\n') + '\n';
}
