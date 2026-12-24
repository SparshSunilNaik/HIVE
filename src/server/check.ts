import type { CheckMethod, CheckSpec, Verdict } from '../shared/contracts.ts';
import { squash, type Finding, type ToolResult } from '../tools/registry.ts';

export interface CheckRecord { check: string; method: CheckMethod; verdict: Verdict; detail: string }

/** One produced result, before it is stored. `content` may be changed by a check that removes bad parts. */
export interface Produced { content: string; mediaType: string; tool?: ToolResult }

/** Runs the checks that code can decide. A failing record leads to another attempt. */
export function runChecks(checks: CheckSpec[], produced: Produced, sources: { name: string; text: string }[]): CheckRecord[] {
  const out: CheckRecord[] = [];
  const text = produced.content;
  const add = (check: string, method: CheckMethod, ok: boolean, detail: string) => out.push({ check, method, verdict: ok ? 'pass' : 'fail', detail });
  for (const check of checks) {
    switch (check.kind) {
      case 'min_chars': add('Long enough', 'structure', text.trim().length >= check.value, `${text.trim().length} characters, at least ${check.value} needed.`); break;
      case 'max_words': { const n = text.trim().split(/\s+/).length; add('Word limit', 'objective', n <= check.value, `${n} words, at most ${check.value} allowed.`); break; }
      case 'must_mention': { const ok = text.toLowerCase().includes(check.value.toLowerCase()); add(`Mentions "${check.value}"`, 'objective', ok, ok ? `"${check.value}" is in the text.` : `The text does not mention "${check.value}".`); break; }
      case 'min_findings': { const n = findings(text).length; add('Enough findings', 'structure', n >= check.value, `${n} findings, at least ${check.value} needed.`); break; }
      case 'quotes_in_source': {
        const all = findings(text);
        const haystacks = sources.map((s) => squash(s.text));
        const good = all.filter((f) => { const q = squash(f.quote); return q.length >= 8 && haystacks.some((h) => h.includes(q)); });
        const removed = all.length - good.length;
        if (removed && good.length) produced.content = JSON.stringify({ findings: good }, null, 2);
        // Invented quotes are removed. Only a result without a single true quote is rejected.
        add('Quotes are in the source', 'objective', all.length === 0 || good.length > 0,
          all.length === 0 ? 'Nothing relevant was found, so there is nothing to check.'
            : good.length === 0 ? 'None of the quotes appear in the text. Copy each quote exactly.'
              : `${good.length} of ${all.length} quotes appear word for word.${removed ? ` ${removed} ${removed === 1 ? 'was' : 'were'} removed.` : ''}`);
        break;
      }
      case 'citations_exist': add('Has citations', 'structure', /\bF\d+\b/.test(text), 'Looks for evidence numbers.'); break;
      case 'tool_verdict': out.push({ check: 'Computed check', method: 'objective', verdict: produced.tool?.verdict ?? 'uncertain', detail: produced.tool?.detail ?? 'The tool gave no verdict.' }); break;
      case 'expected_answer': { const ok = matches(text, check.value); add('Known answer', 'objective', ok, ok ? 'The answer matches the known answer.' : 'The answer does not match the known answer.'); break; }
    }
  }
  return out;
}

const findings = (content: string): Finding[] => {
  try { const f = JSON.parse(content).findings; return Array.isArray(f) ? f : []; } catch { return []; }
};

/** Whole-word match that ignores case, thousands separators and punctuation. */
export function matches(text: string, expected: string): boolean {
  const norm = (s: string) => ` ${s.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/[^\p{L}\p{N}.]+/gu, ' ').replace(/\.(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim()} `;
  return norm(text).includes(norm(expected));
}
