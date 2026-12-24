import type { HarnessId, MissionInput, StrategyId } from '../shared/contracts.ts';
import type { Db } from './db.ts';
import { suggestStrategy } from './plans.ts';

export interface Question { objective: string; inputs?: Pick<MissionInput, 'name' | 'text'>[]; workspace?: string | null; tools?: HarnessId[] }
export interface Advice {
  /** A template, or null for a mission of your own. */
  template: string | null;
  strategy: StrategyId;
  /** Reasons in plain words, the strongest first. */
  why: string[];
  /** What speaks against it. */
  but: string[];
  /** What happened to earlier missions of this kind. */
  history: { missions: number; completed: number; medianSeconds: number | null; medianTokens: number | null } | null;
}

const CHANGE = /\b(fix|repair|implement|add|refactor|rename|change|update|remove|migrate|write)\b[^.?!]{0,80}\b(bug|function|test|tests|code|file|class|method|endpoint|component|module|script|feature|type|api|error|crash)\b/i;
const LOOK = /\b(review|audit|inspect|find (bugs|problems|issues)|look for|security)\b/i;
const median = (v: number[]): number | null => (v.length ? v.sort((a, b) => a - b)[Math.floor((v.length - 1) / 2)]! : null);

/**
 * Suggests how to work on something and says why. These are fixed rules, plus a count of what happened before.
 * Nothing here learns, and the person who asks can always choose something else.
 */
export function advise(db: Db | null, q: Question): Advice {
  const inputs = (q.inputs ?? []).map((i) => ({ mediaType: 'text/plain', ...i }));
  const size = inputs.reduce((s, i) => s + i.text.length, 0);
  const why: string[] = [];
  const but: string[] = [];
  let template: string | null = null;
  let strategy: StrategyId;
  if (q.workspace) {
    const change = CHANGE.test(q.objective) && !LOOK.test(q.objective);
    if (!q.tools?.length) {
      template = 'folder'; strategy = 'map_reduce';
      why.push('You chose a folder, and no coding tool is turned on. HIVE can still count its files, languages and open notes with ordinary code.');
      if (change || LOOK.test(q.objective)) but.push('This does not do what you wrote. For that, turn on a coding tool in Settings.');
    } else if (change) {
      template = 'change'; strategy = 'competing';
      why.push('You chose a folder and describe a change to it. A coding tool changes a private copy, and HIVE tries the result before you see it.');
      why.push(q.tools.length > 1 ? 'With several tools you can let them compete. The change that passes your test wins.' : 'One tool is turned on, so there is one proposal.');
      but.push('Without a test command, nothing shows that the change works.');
    } else {
      template = 'inspect'; strategy = 'map_reduce';
      why.push('You chose a folder and want to know something about it. Coding tools read a copy, and HIVE looks up every line they quote.');
      but.push('Whether a finding is a real problem stays the opinion of a model.');
    }
  } else {
    strategy = suggestStrategy(q.objective, inputs);
    if (inputs.length) {
      template = strategy === 'map_reduce' || strategy === 'hierarchical' ? 'documents' : null;
      why.push(`You added ${inputs.length === 1 ? 'one text' : `${inputs.length} texts`} with ${size.toLocaleString('en-US')} characters. ${strategy === 'hierarchical' ? 'That is more than one agent can read at once, so groups read parts and a lead sums up each group.' : strategy === 'map_reduce' ? 'Several agents read parts at the same time, and code checks every quote.' : 'One agent can read all of it.'}`);
      if (strategy !== 'direct') but.push('In the laboratory, one agent answered simple questions about short texts just as well, with far fewer tokens.');
    } else if (strategy === 'direct') why.push('The question is short. More agents would cost more and, in the laboratory, did not answer better.');
    else if (strategy === 'competing') { why.push('You compare things. Several agents propose an answer without seeing each other, and a critic compares them.'); but.push('It takes about three times the model calls of one agent.'); }
    else if (strategy === 'planner_executor_verifier') { why.push('The objective is long. A model drafts a plan that you review before anything runs.'); but.push('A small model may draft a poor plan. HIVE then uses a standard plan.'); }
    else { why.push('The objective needs a few steps, and each one builds on the one before.'); }
  }
  let history: Advice['history'] = null;
  if (db) {
    const rows = db.all("SELECT state, usage FROM missions WHERE strategy = ? AND template IS ? AND mode = 'live' AND experiment_id IS NULL AND state IN ('completed', 'failed') ORDER BY created_at DESC LIMIT 50", strategy, template);
    if (rows.length) {
      const good = rows.filter((r) => r.state === 'completed').map((r) => JSON.parse(r.usage));
      const seconds = median(good.map((u) => u.activeMs / 1000));
      history = { missions: rows.length, completed: good.length, medianSeconds: seconds === null ? null : Math.round(seconds), medianTokens: median(good.map((u) => u.promptTokens + u.completionTokens + (u.harnessTokens ?? 0))) };
      if (rows.length >= 3 && good.length < rows.length / 2) but.unshift(`Only ${good.length} of your last ${rows.length} missions of this kind were completed.`);
    }
  }
  return { template, strategy, why, but, history };
}
