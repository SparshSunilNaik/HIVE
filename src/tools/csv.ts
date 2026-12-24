/** Parses CSV with quoted fields, escaped quotes and either line ending. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.length > 1 || row[0] !== '') rows.push(row);
  return rows;
}

const NUMBER = /^\s*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?\s*$/;
export const toNumber = (value: string): number | null => (NUMBER.test(value) ? Number(value) : null);

export interface ColumnPart {
  name: string; rows: number; missing: number; numeric: number; sum: number; min: number | null; max: number | null;
  /** Counts per value, up to a limit. */
  values: Record<string, number>; overflow: boolean;
}

const MAX_VALUES = 200;

export function profile(header: string[], rows: string[][]): ColumnPart[] {
  return header.map((name, c) => {
    const part: ColumnPart = { name, rows: rows.length, missing: 0, numeric: 0, sum: 0, min: null, max: null, values: Object.create(null), overflow: false };
    for (const row of rows) {
      const raw = (row[c] ?? '').trim();
      if (!raw) { part.missing++; continue; }
      const n = toNumber(raw);
      if (n !== null) {
        part.numeric++; part.sum += n;
        part.min = part.min === null ? n : Math.min(part.min, n);
        part.max = part.max === null ? n : Math.max(part.max, n);
      }
      count(part, raw, 1);
    }
    return part;
  });
}

function count(part: ColumnPart, value: string, by: number): void {
  if (value in part.values) part.values[value]! += by;
  else if (Object.keys(part.values).length < MAX_VALUES) part.values[value] = by;
  else part.overflow = true;
}

export function merge(parts: ColumnPart[][]): ColumnPart[] {
  const first = parts[0] ?? [];
  return first.map((_, c) => {
    const out: ColumnPart = { name: first[c]!.name, rows: 0, missing: 0, numeric: 0, sum: 0, min: null, max: null, values: Object.create(null), overflow: false };
    for (const part of parts) {
      const p = part[c]!;
      out.rows += p.rows; out.missing += p.missing; out.numeric += p.numeric; out.sum += p.sum;
      if (p.min !== null) out.min = out.min === null ? p.min : Math.min(out.min, p.min);
      if (p.max !== null) out.max = out.max === null ? p.max : Math.max(out.max, p.max);
      for (const [value, n] of Object.entries(p.values)) count(out, value, n);
      out.overflow ||= p.overflow;
    }
    return out;
  });
}
