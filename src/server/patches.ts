/** What a `harness` task stores when it changed files. */
export interface Proposal { summary: string; patch: string; changes: { path: string; status: string; added: number; removed: number }[]; by: string; leftOut: string[]; ignored?: string[] }
/** What a `command` task stores. */
export interface TrialRecord { proposal: string | null; applies: boolean; passed: boolean | null; detail: string; output: string }

export const parseProposal = (content: string): Proposal | null => {
  try { const v = JSON.parse(content); return typeof v.patch === 'string' && Array.isArray(v.changes) ? v : null; } catch { return null; }
};
export const parseTrial = (content: string): TrialRecord | null => {
  try { const v = JSON.parse(content); return typeof v.applies === 'boolean' ? v : null; } catch { return null; }
};
