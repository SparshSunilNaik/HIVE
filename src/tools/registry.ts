import type { PermissionScope, Verdict } from '../shared/contracts.ts';
import type { Schema } from '../server/schema.ts';
import { HiveError } from '../server/errors.ts';
import { parseProposal, parseTrial, type Proposal, type TrialRecord } from '../server/patches.ts';
import { calculate } from './calc.ts';
import { merge, parseCsv, profile, toNumber, type ColumnPart } from './csv.ts';
import { listFiles, readInside } from './files.ts';
import { checkSolution, readProblem, solve, upperBound, type PackSolution } from './packing.ts';

/** What a tool can see. There is no way from here to the database, the network or other missions. */
export interface ToolContext {
  inputs: Record<string, string>;
  /** Results of the tasks this one depends on. */
  results: { key: string; title: string; content: string }[];
  /** Real path of the folder the owner authorised, only for tools with `workspace.read`. */
  workspace: string | null;
}

export interface ToolResult {
  data?: unknown;
  markdown?: string;
  verdict?: Verdict;
  detail?: string;
}

export interface Tool {
  summary: string;
  scopes: PermissionScope[];
  args: Schema;
  run(args: any, context: ToolContext): ToolResult;
}

const none: Schema = { type: 'object', properties: {} };
const int = (minimum: number, maximum: number): Schema => ({ type: 'integer', minimum, maximum });
const parse = <T>(content: string): T => {
  try { return JSON.parse(content) as T; } catch { throw new HiveError('invalid_input', 'An earlier result cannot be read.'); }
};
const input = (context: ToolContext, name: string): string => {
  const text = Object.hasOwn(context.inputs, name) ? context.inputs[name] : undefined;
  if (text === undefined) throw new HiveError('forbidden', `This task may not read "${name}".`);
  return text;
};
const root = (context: ToolContext): string => {
  if (!context.workspace) throw new HiveError('forbidden', 'No folder was authorised for this mission.');
  return context.workspace;
};
const number = (n: number): string => (Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { maximumFractionDigits: 3 }));
const cell = (text: string): string => text.replace(/[|\r\n]/g, ' ').slice(0, 60);

/** Collapses whitespace so that a quote matches across line breaks. */
export const squash = (text: string): string => text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim();

export interface Finding { claim: string; quote: string; source?: string }

export const TOOLS: Record<string, Tool> = {
  check_split: {
    summary: 'Confirms that the parts of a text cover it exactly once.', scopes: ['inputs.read'],
    args: { type: 'object', required: ['parts'], properties: { parts: { type: 'array', maxItems: 400, items: { type: 'object', required: ['input', 'start', 'end'], properties: { input: { type: 'string', maxLength: 200 }, start: int(0, 1e8), end: int(0, 1e8) } } } } },
    run({ parts }, context) {
      const byInput = new Map<string, { start: number; end: number }[]>();
      for (const p of parts) byInput.set(p.input, [...(byInput.get(p.input) ?? []), p]);
      const gaps: string[] = [];
      for (const [name, list] of byInput) {
        let at = 0;
        for (const p of list.sort((a, b) => a.start - b.start)) { if (p.start !== at) gaps.push(`${name} at ${at}`); at = p.end; }
        if (at !== input(context, name).length) gaps.push(`${name} at ${at}`);
      }
      return {
        data: { sources: byInput.size, parts: parts.length, characters: parts.reduce((s: number, p: any) => s + p.end - p.start, 0) },
        verdict: gaps.length ? 'fail' : 'pass', detail: gaps.length ? `Not covered exactly once: ${gaps.join(', ')}.` : `${parts.length} parts cover ${byInput.size} ${byInput.size === 1 ? 'source' : 'sources'} exactly once.`,
      };
    },
  },

  number_evidence: {
    summary: 'Looks up every quote in its source and numbers the ones that are there.', scopes: ['inputs.read'], args: none,
    run(_args, context) {
      const sources = Object.entries(context.inputs).map(([name, text]) => ({ name, text: squash(text) }));
      const evidence: { id: string; claim: string; quote: string; source: string }[] = [];
      const seen = new Set<string>();
      let rejected = 0;
      for (const result of context.results) {
        for (const f of parse<{ findings: Finding[] }>(result.content).findings) {
          const quote = squash(f.quote);
          const source = sources.find((s) => s.text.includes(quote));
          if (!source) { rejected++; continue; }
          if (seen.has(quote)) continue;
          seen.add(quote);
          evidence.push({ id: `F${evidence.length + 1}`, claim: f.claim, quote: f.quote, source: source.name });
        }
      }
      return {
        data: { evidence }, verdict: evidence.length ? 'pass' : 'fail',
        detail: `${evidence.length} quotes were found word for word in the sources.${rejected ? ` ${rejected} were not found and were left out.` : ''}`,
      };
    },
  },

  check_citations: {
    summary: 'Confirms that every citation points to numbered evidence.', scopes: ['compute'], args: none,
    run(_args, context) {
      const known = new Set<string>();
      const texts: string[] = [];
      for (const r of context.results) {
        try { const e = JSON.parse(r.content)?.evidence; if (Array.isArray(e)) { for (const x of e) known.add(x.id); continue; } } catch { /* a text */ }
        texts.push(r.content);
      }
      const cited = [...new Set(texts.join('\n').match(/\bF\d+\b/g) ?? [])];
      const wrong = cited.filter((c) => !known.has(c));
      const paragraphs = texts.join('\n').split(/\n+/).filter((p) => p.trim().length > 80 && !p.trim().startsWith('#'));
      const bare = paragraphs.filter((p) => !/\bF\d+\b/.test(p)).length;
      const ok = cited.length > 0 && wrong.length === 0;
      return {
        data: { cited, unknown: wrong, paragraphs: paragraphs.length, withoutCitation: bare }, verdict: ok ? 'pass' : 'fail',
        detail: ok ? `All ${cited.length} citations point to checked quotes. ${bare} of ${paragraphs.length} paragraphs have no citation.`
          : wrong.length ? `These citations do not exist: ${wrong.join(', ')}.` : 'The text cites no evidence.',
      };
    },
  },

  csv_profile: {
    summary: 'Measures the columns of some rows of a table.', scopes: ['inputs.read', 'compute'],
    args: { type: 'object', required: ['input', 'from', 'to'], properties: { input: { type: 'string', maxLength: 200 }, from: int(0, 1e7), to: int(0, 1e7) } },
    run({ input: name, from, to }, context) {
      const [header = [], ...rows] = parseCsv(input(context, name));
      return { data: { columns: profile(header, rows.slice(from, to)) } };
    },
  },
  csv_merge: {
    summary: 'Combines the measurements of all parts of a table.', scopes: ['compute'], args: none,
    run(_args, context) { return { data: { columns: merge(context.results.map((r) => parse<{ columns: ColumnPart[] }>(r.content).columns)) } }; },
  },
  csv_recompute: {
    summary: 'Measures the whole table again in another way and compares.', scopes: ['inputs.read', 'compute'],
    args: { type: 'object', required: ['input'], properties: { input: { type: 'string', maxLength: 200 } } },
    run({ input: name }, context) {
      const claimed = parse<{ columns: ColumnPart[] }>(context.results[0]!.content).columns;
      const [header = [], ...rows] = parseCsv(input(context, name));
      const wrong: string[] = [];
      header.forEach((column, c) => {
        const values = rows.map((r) => (r[c] ?? '').trim());
        const numbers = values.map(toNumber).filter((n): n is number => n !== null).sort((a, b) => a - b);
        const mine = claimed[c];
        const sum = numbers.reduce((a, b) => a + b, 0);
        // Rounding grows with the size of the numbers, not with their sum: a balanced ledger adds up to zero.
        const size = numbers.reduce((a, b) => a + Math.abs(b), 0);
        const same = mine && mine.name === column && mine.rows === rows.length && mine.missing === values.filter((v) => !v).length && mine.numeric === numbers.length
          && Math.abs(mine.sum - sum) <= 1e-9 * Math.max(1, size) && mine.min === (numbers[0] ?? null) && mine.max === (numbers.at(-1) ?? null);
        if (!same) wrong.push(column);
      });
      return {
        data: { columns: header.length, rows: rows.length, wrong }, verdict: wrong.length ? 'fail' : 'pass',
        detail: wrong.length ? `A second calculation disagrees on: ${wrong.join(', ')}.` : `A second calculation over all ${rows.length} rows agrees on all ${header.length} columns.`,
      };
    },
  },
  csv_report: {
    summary: 'Writes the table summary.', scopes: ['compute'], args: none,
    run(_args, context) {
      const columns = context.results.map((r) => parse<{ columns?: ColumnPart[] | number }>(r.content).columns).find(Array.isArray) as ColumnPart[];
      const rows = columns[0]?.rows ?? 0;
      const lines = columns.map((c) => c.numeric > 0 && c.numeric + c.missing === c.rows
        ? `| ${cell(c.name)} | number | ${number(c.missing)} | ${number(c.min!)} | ${number(c.sum / c.numeric)} | ${number(c.max!)} |`
        : `| ${cell(c.name)} | text | ${number(c.missing)} | | | |`);
      const groups = columns.filter((c) => !c.overflow && c.numeric === 0 && Object.keys(c.values).length <= 12)
        .map((c) => `### ${cell(c.name)}\n\n${Object.entries(c.values).sort((a, b) => b[1] - a[1]).map(([v, n]) => `- ${cell(v)}: ${number(n)}`).join('\n')}`);
      const notes = columns.filter((c) => c.missing > 0).map((c) => `- ${cell(c.name)} is empty in ${number(c.missing)} of ${number(rows)} rows.`);
      return { markdown: `## Table summary\n\n${number(rows)} rows and ${columns.length} columns.\n\n| Column | Type | Empty | Lowest | Average | Highest |\n| --- | --- | ---: | ---: | ---: | ---: |\n${lines.join('\n')}\n\n${groups.join('\n\n')}\n\n## Worth a look\n\n${notes.join('\n') || '- No column has empty cells.'}\n` };
    },
  },

  pack_solve: {
    summary: 'Solves a packing problem with one method.', scopes: ['inputs.read', 'compute'],
    args: { type: 'object', required: ['input', 'method', 'seed'], properties: { input: { type: 'string', maxLength: 200 }, method: { type: 'string', enum: ['densest first', 'most valuable first', 'shuffle and improve', 'every combination'] }, seed: int(0, 4294967295) } },
    run({ input: name, method, seed }, context) { return { data: solve(readProblem(input(context, name)), method, seed) }; },
  },
  pack_judge: {
    summary: 'Recomputes every proposed solution and ranks them.', scopes: ['inputs.read', 'compute'],
    args: { type: 'object', required: ['input'], properties: { input: { type: 'string', maxLength: 200 } } },
    run({ input: name }, context) {
      const p = readProblem(input(context, name));
      const ranked = context.results.map((r) => { const s = parse<PackSolution>(r.content); return { ...s, error: checkSolution(p, s) }; }).sort((a, b) => Number(!!a.error) - Number(!!b.error) || b.value - a.value);
      const best = ranked[0];
      const bound = upperBound(p);
      if (!best || best.error) return { data: { ranked, bound }, verdict: 'fail', detail: 'No proposed solution is valid.' };
      const optimal = best.method === 'every combination' || ranked.some((s) => !s.error && s.method === 'every combination' && s.value === best.value);
      return {
        data: { ranked, bound, optimal, capacity: p.capacity }, verdict: 'pass',
        detail: `${ranked.filter((s) => !s.error).length} of ${ranked.length} solutions are valid. The best has value ${number(best.value)}, ${optimal ? 'which is the optimum' : `at most ${number(bound - best.value)} below the optimum`}.`,
      };
    },
  },
  pack_report: {
    summary: 'Writes up the winning solution.', scopes: ['compute'], args: none,
    run(_args, context) {
      const j = parse<{ ranked: (PackSolution & { error: string | null })[]; bound: number; optimal: boolean; capacity: number }>(context.results[0]!.content);
      const best = j.ranked[0]!;
      return { markdown: `## Best solution\n\nPack ${best.chosen.length} items with a total value of **${number(best.value)}** and a weight of ${number(best.weight)} out of ${number(j.capacity)}.\n\n${best.chosen.map((c) => `- ${cell(c)}`).join('\n')}\n\n## How the methods compared\n\n| Method | Value | Weight | Valid |\n| --- | ---: | ---: | --- |\n${j.ranked.map((s) => `| ${s.method} | ${number(s.value)} | ${number(s.weight)} | ${s.error ? `no: ${cell(s.error)}` : 'yes'} |`).join('\n')}\n\n${j.optimal ? 'The best value is the true optimum: one method tried every combination.' : `No method proved the optimum. No solution can be worth more than ${number(j.bound)}.`}\n` };
    },
  },

  folder_measure: {
    summary: 'Counts files and lines in parts of the authorised folder.', scopes: ['workspace.read'],
    args: { type: 'object', required: ['parts'], properties: { parts: { type: 'array', minItems: 1, maxItems: 400, items: { type: 'string', maxLength: 300 } } } },
    run({ parts }, context) {
      const base = root(context);
      const wanted = new Set(parts);
      const types: Record<string, { files: number; lines: number }> = Object.create(null);
      const marks: { path: string; line: number; text: string }[] = [];
      let largest: { path: string; lines: number }[] = [];
      let files = 0; let lines = 0; let unread = 0;
      for (const file of listFiles(base).files) {
        if (!wanted.has(file.top)) continue;
        files++;
        const text = readInside(base, file.path);
        const ext = /\.([A-Za-z0-9]{1,10})$/.exec(file.path)?.[1]?.toLowerCase() ?? 'other';
        const type = (types[ext] ??= { files: 0, lines: 0 });
        type.files++;
        if (text === null) { unread++; continue; }
        const rows = text.split('\n');
        const n = text === '' ? 0 : rows.length - (text.endsWith('\n') ? 1 : 0);
        type.lines += n; lines += n;
        largest.push({ path: file.path, lines: n });
        if (marks.length < 100) rows.forEach((row, i) => { if (/\b(TODO|FIXME|HACK)\b/.test(row) && marks.length < 100) marks.push({ path: file.path, line: i + 1, text: row.trim().slice(0, 140) }); });
      }
      largest = largest.sort((a, b) => b.lines - a.lines).slice(0, 8);
      return { data: { parts, files, lines, unread, types, marks, largest } };
    },
  },
  folder_merge: {
    summary: 'Combines the counts of all parts of the folder.', scopes: ['compute'], args: none,
    run(_args, context) {
      const out = { files: 0, lines: 0, unread: 0, types: Object.create(null) as Record<string, { files: number; lines: number }>, marks: [] as any[], largest: [] as any[], parts: [] as any[] };
      for (const r of context.results) {
        const p = parse<any>(r.content);
        out.files += p.files; out.lines += p.lines; out.unread += p.unread;
        out.parts.push({ name: p.parts.join(', '), files: p.files, lines: p.lines });
        for (const [ext, t] of Object.entries<any>(p.types)) { const o = (out.types[ext] ??= { files: 0, lines: 0 }); o.files += t.files; o.lines += t.lines; }
        out.marks.push(...p.marks); out.largest.push(...p.largest);
      }
      out.largest = out.largest.sort((a, b) => b.lines - a.lines).slice(0, 10);
      out.marks = out.marks.slice(0, 40);
      return { data: out };
    },
  },
  folder_recount: {
    summary: 'Counts the whole folder again in one pass and compares.', scopes: ['workspace.read'], args: none,
    run(_args, context) {
      const claimed = parse<{ files: number; lines: number }>(context.results[0]!.content);
      const base = root(context);
      const list = listFiles(base);
      let lines = 0;
      for (const f of list.files) { const t = readInside(base, f.path); if (t) { for (let i = 0; i < t.length; i++) if (t.charCodeAt(i) === 10) lines++; if (!t.endsWith('\n')) lines++; } }
      const ok = list.files.length === claimed.files && lines === claimed.lines;
      return { data: { files: list.files.length, lines }, verdict: ok ? 'pass' : 'fail', detail: ok ? `A second count agrees: ${number(list.files.length)} files and ${number(lines)} lines.${list.truncated ? ' The folder is larger than HIVE reads, so this covers its first part.' : ''}` : `A second count found ${list.files.length} files and ${lines} lines instead. The folder may have changed.` };
    },
  },
  folder_report: {
    summary: 'Writes the folder survey.', scopes: ['compute'], args: none,
    run(_args, context) {
      const d = context.results.map((r) => parse<any>(r.content)).find((x) => x.types);
      const types = Object.entries<any>(d.types).sort((a, b) => b[1].lines - a[1].lines).slice(0, 12);
      return { markdown: `## Folder survey\n\n${number(d.files)} files and ${number(d.lines)} lines of text.${d.unread ? ` ${number(d.unread)} files are binary or larger than 1 MB and were only counted.` : ''} Hidden, generated and secret-looking files were left out.\n\n| Part | Files | Lines |\n| --- | ---: | ---: |\n${d.parts.sort((a: any, b: any) => b.lines - a.lines).map((p: any) => `| ${cell(p.name)} | ${number(p.files)} | ${number(p.lines)} |`).join('\n')}\n\n## File types\n\n| Type | Files | Lines |\n| --- | ---: | ---: |\n${types.map(([e, t]) => `| ${cell(e)} | ${number(t.files)} | ${number(t.lines)} |`).join('\n')}\n\n## Longest files\n\n${d.largest.map((l: any) => `- ${cell(l.path)}: ${number(l.lines)} lines`).join('\n') || '- None'}\n\n## Open notes in the code\n\n${d.marks.slice(0, 20).map((m: any) => `- ${cell(m.path)}, line ${m.line}: ${cell(m.text)}`).join('\n') || '- No TODO, FIXME or HACK notes.'}\n` };
    },
  },

  pick_change: {
    summary: 'Compares proposed changes by what happened when they were tried.', scopes: ['compute'],
    args: { type: 'object', required: ['tested'], properties: { tested: { type: 'boolean' } } },
    run({ tested }, context) {
      const tries = context.results.map((r) => parseTrial(r.content)).filter((t): t is TrialRecord => !!t?.proposal);
      const lines = (p: Proposal) => p.changes.reduce((n, c) => n + c.added + c.removed, 0);
      const rank = (t: TrialRecord | undefined) => (!t ? 3 : t.passed ? 0 : t.passed === null ? 1 : 2);
      const all = context.results.flatMap((r) => { const p = parseProposal(r.content); return p ? [{ key: r.key, proposal: p, trial: tries.find((t) => t.proposal === r.key) }] : []; })
        .sort((a, b) => rank(a.trial) - rank(b.trial) || lines(a.proposal) - lines(b.proposal));
      const best = all[0];
      if (!best) return { data: { chosen: null, ranked: [] }, verdict: 'fail', detail: 'No tool produced a change.' };
      const good = rank(best.trial) < 2;
      return {
        data: { chosen: best.key, by: best.proposal.by, tested, passed: best.trial?.passed ?? null, summary: best.proposal.summary, patch: best.proposal.patch, changes: best.proposal.changes, leftOut: best.proposal.leftOut, ignored: best.proposal.ignored, ranked: all.map((a) => ({ key: a.key, by: a.proposal.by, lines: lines(a.proposal), files: a.proposal.changes.length, passed: a.trial?.passed ?? null, applies: a.trial?.applies ?? false, detail: a.trial?.detail ?? 'It was not tried.' })) },
        verdict: good ? 'pass' : 'fail',
        detail: `${all.length > 1 ? `${all.filter((a) => rank(a.trial) < 2).length} of ${all.length} changes ${tested ? 'passed' : 'fit'}. ` : ''}${best.trial?.detail ?? 'The change was not tried.'}`,
      };
    },
  },
  change_report: {
    summary: 'Describes the chosen change.', scopes: ['compute'], args: none,
    run(_args, context) {
      const pick = context.results.map((r) => { try { return JSON.parse(r.content); } catch { return null; } }).find((v) => v && 'chosen' in v);
      if (!pick?.chosen) return { markdown: '## No change\n\nNo tool produced a change that HIVE could use. The tasks show what happened.\n' };
      const before = context.results.map((r) => parseTrial(r.content)).find((t) => t && !t.proposal);
      const state = (r: any) => (!r.applies ? 'does not fit' : r.passed === null ? 'fits, not tested' : r.passed ? 'tests passed' : 'tests failed');
      const risky = (pick.changes as Proposal['changes']).filter((c) => /(^|\/)(\.github|\.gitlab-ci\.yml|\.husky|Makefile|package\.json|[^/]*\.(sh|ya?ml))(\/|$)/.test(c.path)).map((c) => c.path);
      const guards = (pick.changes as Proposal['changes']).filter((c) => /(^|\/)(tests?|spec|__tests__|check)(\/|[._-]|$)|[._-](test|spec)\./i.test(c.path)).map((c) => c.path);
      return { markdown: [
        `## The change\n\n${String(pick.summary).trim() || 'The tool gave no summary.'}`,
        `| File | Change | Added | Removed |\n| --- | --- | ---: | ---: |\n${pick.changes.map((c: any) => `| ${c.path.replace(/[|\r\n`]/g, ' ')} | ${c.status} | ${c.added} | ${c.removed} |`).join('\n')}`,
        `## Does it work\n\n${before ? `- Before the change: ${before.detail}\n` : ''}- With the change: ${pick.ranked[0].detail}`,
        risky.length ? `**Look closely:** it touches files that can start programs or set up services: ${risky.join(', ')}.` : '',
        guards.length ? `**Tests changed:** it changes files that test the project: ${guards.map(cell).join(', ')}. A run that passes says less then.` : '',
        pick.ranked.length > 1 ? `## All proposals\n\n| Proposal | Made by | Lines | Result |\n| --- | --- | ---: | --- |\n${pick.ranked.map((r: any) => `| ${r.key}${r.key === pick.chosen ? ' (chosen)' : ''} | ${cell(r.by)} | ${r.lines} | ${state(r)} |`).join('\n')}` : '',
        pick.ignored?.length ? `The tool also made files that your project tells Git to ignore. They are not in the patch: ${pick.ignored.slice(0, 12).map(cell).join(', ')}${pick.ignored.length > 12 ? ' and more' : ''}.` : '',
        pick.leftOut?.length ? `HIVE did not show these files to the tools: ${pick.leftOut.slice(0, 12).map(cell).join(', ')}${pick.leftOut.length > 12 ? ' and more' : ''}.` : '',
        '## Apply it\n\nYour folder is unchanged. Save the patch from this page, read it, then run `git apply` with its file name in the project folder.',
      ].filter(Boolean).join('\n\n') + '\n' };
    },
  },
  check_observations: {
    summary: 'Looks up every quoted line in the project.', scopes: ['workspace.read'], args: none,
    run(_args, context) {
      const base = root(context);
      const kept: { id: string; file: string; line: number; quote: string; problem: string; severity: string; by: string[] }[] = [];
      let rejected = 0;
      let total = 0;
      for (const r of context.results) {
        for (const o of parse<{ observations: { file: string; quote: string; problem: string; severity: string }[] }>(r.content).observations) {
          total++;
          const file = o.file.replace(/^\.\//, '').replace(/:\d+(:\d+)?$/, '');
          const wanted = squash(o.quote);
          let text: string | null = null;
          try { text = readInside(base, file); } catch { /* a path outside the folder is wrong as well */ }
          const line = text === null || wanted.length < 3 ? -1 : text.split('\n').findIndex((l) => squash(l).includes(wanted));
          if (line < 0) { rejected++; continue; }
          const same = kept.find((k) => k.file === file && k.line === line + 1);
          if (same) { if (!same.by.includes(r.title)) same.by.push(r.title); same.problem = `${same.problem} ${o.problem}`.slice(0, 1500); continue; }
          kept.push({ id: '', file, line: line + 1, quote: o.quote.trim().slice(0, 300), problem: o.problem, severity: o.severity, by: [r.title] });
        }
      }
      const weight = { high: 0, medium: 1, low: 2 } as Record<string, number>;
      kept.sort((a, b) => weight[a.severity]! - weight[b.severity]! || (a.file < b.file ? -1 : 1));
      kept.forEach((k, i) => { k.id = `P${i + 1}`; });
      return {
        data: { observations: kept, rejected, looked: context.results.length }, verdict: context.results.length && (kept.length || !total) ? 'pass' : 'fail',
        detail: !context.results.length ? 'No tool finished its reading.' : !total ? 'The tools reported no problems.' : `${total - rejected} of ${total} quoted lines are in the files.${rejected ? ` ${rejected} ${rejected === 1 ? 'was' : 'were'} not found and left out.` : ''}`,
      };
    },
  },
  project_report: {
    summary: 'Writes the report about a project.', scopes: ['compute'], args: none,
    run(_args, context) {
      const d = parse<{ observations: { id: string; file: string; line: number; quote: string; problem: string; severity: string }[]; rejected: number; looked: number }>(context.results[0]!.content);
      const list = d.observations.map((o) => `### ${o.id}. ${cell(o.file)}, line ${o.line}\n\nSeverity: ${o.severity}\n\n${o.problem.trim()}\n\n\`\`\`\n${o.quote.replace(/`/g, "'")}\n\`\`\``).join('\n\n');
      return { markdown: `## What the tools found\n\n${d.observations.length ? `${d.observations.length} observations from ${d.looked} readings. Each quoted line is really in the file. Whether it is a problem is the opinion of a model, so check before you act.\n\n${list}` : 'The tools reported nothing that HIVE could confirm. That does not show that the project has no faults.'}\n` };
    },
  },

  calculate: {
    summary: 'Works out an arithmetic expression.', scopes: ['compute'],
    args: { type: 'object', required: ['expression'], properties: { expression: { type: 'string', minLength: 1, maxLength: 400 } } },
    run({ expression }) { const { text, exact } = calculate(expression); return { markdown: `${expression.trim()} ${exact ? '=' : '≈'} **${text}**\n`, verdict: 'pass', detail: exact ? 'Computed exactly by code, with whole numbers and fractions.' : 'Computed by code with fractions. Only the last of the 15 decimal places is rounded.' }; },
  },

  count_primes: {
    summary: 'Counts the prime numbers in a range.', scopes: ['compute'],
    args: { type: 'object', required: ['from', 'to'], properties: { from: int(0, 1e9), to: int(0, 1e9) } },
    run({ from, to }) {
      let count = 0;
      for (let n = Math.max(2, from); n < to; n++) {
        let prime = n === 2 || n % 2 === 1;
        for (let d = 3; prime && d * d <= n; d += 2) if (n % d === 0) prime = false;
        if (prime) count++;
      }
      return { data: { count } };
    },
  },
  add_counts: {
    summary: 'Adds up partial counts and compares them with a known answer.', scopes: ['compute'],
    args: { type: 'object', required: ['known'], properties: { known: int(0, 1e9) } },
    run({ known }, context) {
      const total = context.results.reduce((s, r) => s + parse<{ count: number }>(r.content).count, 0);
      return { data: { total }, verdict: total === known ? 'pass' : 'fail', detail: total === known ? `The total ${number(total)} matches the published value.` : `The total ${total} should be ${known}.` };
    },
  },
};
