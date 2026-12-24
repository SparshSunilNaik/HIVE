import { HARNESS_IDS, type HarnessId, type HiveEvent, type Mission, type MissionMode, type Outcome, type PermissionScope, type StrategyId, type TaskState } from '../src/shared/contracts.ts';
import { TOOLS } from '../src/shared/tools.ts';
import { store } from './store.ts';

export const MODES: Record<MissionMode, { label: string; about: string }> = {
  simulation: { label: 'Simulation', about: 'Scripted work. No model runs and the results are not real.' },
  deterministic: { label: 'Ordinary code', about: 'Real work done by built-in tools. No model is used.' },
  live: { label: 'Live model', about: 'A language model does the work, so results can be wrong.' },
};
export const STRATEGIES: Record<StrategyId, { label: string; about: string }> = {
  direct: { label: 'One agent', about: 'One agent answers. Best for small questions.' },
  pipeline: { label: 'Step by step', about: 'Each step builds on the one before it.' },
  map_reduce: { label: 'Divide and combine', about: 'Parts are handled separately, then combined. Good for long documents.' },
  planner_executor_verifier: { label: 'Plan, do, check', about: 'A model drafts a plan for you to review, and every step is checked.' },
  competing: { label: 'Compete', about: 'Several agents propose an answer, and a critic compares them.' },
  hierarchical: { label: 'Teams', about: 'Readers work in small groups, and each group has a lead who sums up. Good for many documents.' },
};
export const OUTCOMES: Record<Outcome, { label: string; about: string; tone: string }> = {
  verified: { label: 'Verified by code', about: 'Code computed the result a second time, or checked it against the rules.', tone: 'good' },
  tested: { label: 'Tested', about: 'Your test command passed with this change. That shows only what the tests cover.', tone: 'good' },
  evidence_checked: { label: 'Evidence checked', about: 'Code found every quote in your sources. The conclusions are still written by a model.', tone: 'good' },
  reviewed: { label: 'Reviewed by a model', about: 'Another model call judged the result. That is an opinion, not proof.', tone: 'info' },
  unverified: { label: 'Not verified', about: 'Nothing checked this beyond its form.', tone: 'warn' },
  disputed: { label: 'Disputed', about: 'A check failed or stayed uncertain. Read the checks before you use this.', tone: 'bad' },
  simulated: { label: 'Simulated', about: 'Scripted for demonstration.', tone: 'sim' },
};
export const SCOPES: Record<PermissionScope, { label: string; about: string }> = {
  'model.local': { label: 'Use the local model', about: 'Your text is sent to the model server on this computer.' },
  'model.remote': { label: 'Send text to a remote model', about: 'Your objective and inputs leave this computer. The provider may charge you.' },
  'inputs.read': { label: 'Read the inputs of this mission', about: 'Only the files you added here.' },
  'workspace.read': { label: 'Read one folder', about: 'Read only. Hidden files and links out of the folder are skipped.' },
  compute: { label: 'Run built-in calculations', about: 'Fixed tools that ship with HIVE. They cannot run commands.' },
  'workspace.copy': { label: 'Give the tool a private copy of one folder', about: 'The tool works on the copy. Your folder stays as it is. Files with secrets are left out.' },
  'command.run': { label: 'Run your test command', about: 'It runs in a private copy, without network and without your files. It is still code from the project.' },
  ...(Object.fromEntries(HARNESS_IDS.map((h) => [`harness.${h}`, { label: `Let ${TOOLS[h].label} do tasks`, about: 'It runs as a program of its own, only for this mission.' }])) as Record<`harness.${HarnessId}`, { label: string; about: string }>),
};
export const MISSION_STATES: Record<Mission['state'], string> = { planning: 'Planning', planned: 'Ready to start', running: 'Running', paused: 'Paused', completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled' };
export const TASK_STATES: Record<TaskState, string> = { pending: 'Waiting for others', ready: 'In the queue', awaiting_approval: 'Needs your approval', running: 'Working', retry_wait: 'Will try again', succeeded: 'Done', failed: 'Failed', cancelled: 'Cancelled', blocked: 'Blocked' };
export const EXECUTORS = { model: 'Language model', tool: 'Built-in tool', system: 'HIVE itself', simulated: 'Scripted', harness: 'Coding tool', command: 'Test run' } as const;
export const doneBy = (t: { executor: keyof typeof EXECUTORS; harness?: { id: HarnessId } }): string => (t.harness ? TOOLS[t.harness.id].label : EXECUTORS[t.executor]);

export function duration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '';
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
  const all = Math.round(s);
  const m = Math.floor(all / 60);
  const [big, small] = m < 60 ? [`${m} min`, all % 60 ? `${all % 60} s` : ''] : [`${Math.floor(m / 60)} h`, m % 60 ? `${m % 60} min` : ''];
  return small ? `${big} ${small}` : big;
}
export const count = (n: number): string => n.toLocaleString('en-US');
export const plural = (n: number, one: string, many = `${one}s`): string => `${count(n)} ${n === 1 ? one : many}`;
export const bytes = (n: number): string => (n < 1000 ? `${n} bytes` : n < 1e6 ? `${(n / 1000).toFixed(1)} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(1)} GB`);
const clockFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dayFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const clock = (at: number): string => clockFormat.format(at);
export const when = (at: number): string => dayFormat.format(at);

export type Tone = 'good' | 'bad' | 'warn' | 'info' | 'plain' | 'sim';
/** One recorded event in plain words. Nothing here is guessed: every part comes from the event itself. */
export function describe(e: HiveEvent, titles?: Record<string, string>): { text: string; detail?: string; tone: Tone } {
  const who = e.agentId ? store.world.agents.get(e.agentId)?.name ?? 'An agent' : 'HIVE';
  const task = (id: string | null | undefined = e.taskId): string => { const t = id && (titles?.[id] ?? store.world.tasks.get(id)?.title); return t ? `"${t}"` : 'a task'; };
  const mission = e.missionId && store.world.missions.get(e.missionId)?.title;
  const m = mission ? `"${mission}"` : 'The mission';
  const d = e.data;
  switch (e.type) {
    case 'mission.created': return { text: `New mission: "${d.title}"`, tone: 'info' };
    case 'mission.planned': return { text: `The plan for ${m} has ${plural(d.tasks.length, 'task')}`, detail: d.note, tone: 'plain' };
    case 'mission.started': return { text: `${m} started`, tone: 'info' };
    case 'mission.paused': return { text: `${m} is paused`, detail: d.reason ?? undefined, tone: 'warn' };
    case 'mission.resumed': return { text: `${m} continues`, tone: 'info' };
    case 'mission.completed': return { text: `${m} is complete`, detail: OUTCOMES[d.outcome as Outcome]?.label, tone: 'good' };
    case 'mission.failed': return { text: `${m} failed`, detail: d.error, tone: 'bad' };
    case 'mission.cancelled': return { text: `${m} was cancelled`, tone: 'warn' };
    case 'mission.replanned': return { text: `Part of ${m} was planned again`, detail: d.reason, tone: 'warn' };
    case 'mission.budget': return { text: `The budget of ${m} was raised`, tone: 'plain' };
    case 'mission.deleted': return { text: `"${d.title}" was deleted`, tone: 'plain' };
    case 'mission.requested': return { text: `${d.client ?? 'A program'} asks you to start ${m}`, tone: 'warn' };
    case 'tool.started': return { text: `${who} hands ${task()} to ${TOOLS[d.tool as HarnessId]?.label ?? 'a coding tool'}`, detail: { none: 'It sees no files.', read: 'It reads a private copy.', write: 'It changes a private copy.' }[d.access as 'none'], tone: 'plain' };
    case 'tool.ended': { const name = TOOLS[d.tool as HarnessId]?.label ?? 'The coding tool'; return d.ok ? { text: `${name} finished ${task()}`, detail: duration(d.ms), tone: 'plain' } : { text: `${name} stopped without a result`, detail: d.reason, tone: 'warn' }; }
    case 'plan.started': return { text: `${who} is drafting a plan`, tone: 'plain' };
    case 'plan.rejected': return { text: `The draft plan had a fault and is written again`, detail: d.reason, tone: 'warn' };
    case 'plan.ended': return { text: `${who} finished planning`, tone: 'plain' };
    case 'task.ready': return { text: `${task()} is ready to start`, tone: 'plain' };
    case 'task.awaiting_approval': return { text: `${task()} waits for your approval`, tone: 'warn' };
    case 'task.approved': return { text: `You approved ${task()}`, tone: 'good' };
    case 'task.rejected': return { text: `You declined ${task()}`, tone: 'warn' };
    case 'task.assigned': return { text: `${who} takes ${d.title ? `"${d.title}"` : task()}`, detail: d.standIn ? 'Standing in for a busy colleague.' : d.attempt > 1 ? `Attempt ${d.attempt}` : undefined, tone: 'plain' };
    case 'task.started': return { text: `${who} started ${task()}`, tone: 'plain' };
    case 'task.succeeded': return d.verdict === 'fail' ? { text: `${who} found a problem in ${task()}`, detail: duration(d.ms), tone: 'warn' } : { text: `${who} finished ${task()}`, detail: duration(d.ms), tone: 'good' };
    case 'task.retry': return { text: `${task()} will be tried again`, detail: `${d.reason} Attempt ${d.attempt} of ${d.of} failed.`, tone: 'warn' };
    case 'task.failed': return { text: `${task()} failed`, detail: d.reason, tone: 'bad' };
    case 'task.blocked': return { text: `${task()} cannot run, because an earlier task failed`, tone: 'bad' };
    case 'task.cancelled': return { text: `${task()} was cancelled`, tone: 'plain' };
    case 'task.interrupted': return { text: `${task()} was interrupted and goes back to the queue`, detail: d.reason, tone: 'warn' };
    case 'task.stalled': return { text: `${who} stopped responding`, detail: `No sign of life for ${duration(d.silentMs)}.`, tone: 'warn' };
    case 'task.discarded': return { text: `A late result for ${task()} was discarded`, detail: d.reason, tone: 'plain' };
    case 'task.context_cut': return { text: `Some text was too long for ${task()} and was shortened`, tone: 'warn' };
    case 'message.delivered': return d.kind === 'assignment' ? { text: `${who} received an assignment: ${task()}`, tone: 'plain' } : { text: `${d.courier ? store.world.agents.get(d.courier)?.name ?? 'A courier' : 'A courier'} delivered ${({ evidence: 'evidence', dependency_result: 'a result', verification_result: 'a check result', conflict: 'a conflict', replan_request: 'a request to plan again', completion: 'the finished work' } as Record<string, string>)[d.kind] ?? 'a message'}${e.taskId && d.kind !== 'completion' ? ` for ${task()}` : ''}`, detail: d.summary, tone: 'plain' };
    case 'verification.recorded': return { text: `${{ pass: 'Check passed', fail: 'Check failed', uncertain: 'Check undecided' }[d.verdict as 'pass']}: ${d.check}`, detail: d.detail, tone: d.verdict === 'pass' ? 'good' : d.verdict === 'fail' ? 'bad' : 'warn' };
    case 'artifact.created': return { text: `${who} stored a result`, detail: d.name, tone: 'plain' };
    case 'governor.hold': return { text: 'New work is on hold', detail: d.reason, tone: 'warn' };
    case 'governor.release': return { text: 'Work continues', detail: d.simulated ? 'The simulated pressure is over.' : undefined, tone: 'info' };
    case 'governor.emergency': return { text: 'Emergency stop: everything was halted', tone: 'bad' };
    case 'governor.cleared': return { text: 'The emergency stop was lifted', tone: 'info' };
    case 'agent.renamed': return { text: `An agent is now called ${d.name}`, tone: 'plain' };
    case 'colony.resized': return { text: `The colony changed from ${d.from} to ${d.to} agents`, tone: 'plain' };
    case 'role.created': return { text: `New custom role: ${d.name}`, tone: 'plain' };
    case 'role.removed': return { text: 'A custom role was removed', tone: 'plain' };
    case 'settings.changed': return { text: 'Settings were changed', detail: d.changed?.join(', '), tone: 'plain' };
    case 'system.recovered': return { text: 'HIVE recovered after a restart', detail: `${plural(d.interrupted, 'task')} went back to the queue.`, tone: 'info' };
    case 'backup.created': return { text: 'A backup was saved', detail: d.name, tone: 'plain' };
    case 'experiment.started': return { text: `Experiment started: ${d.title ?? ''}`, tone: 'info' };
    case 'experiment.progress': return { text: `Experiment: ${Math.round((d.progress ?? 0) * 100)}% of the conditions are done`, tone: 'plain' };
    case 'experiment.ended': return { text: `Experiment ended: ${d.title ?? ''}`, detail: d.state, tone: 'info' };
    default: return { text: e.type.replace(/[._]/g, ' '), tone: 'plain' };
  }
}
