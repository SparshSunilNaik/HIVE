import { rng } from '../shared/random.ts';
import { HiveError } from '../server/errors.ts';
import { validate, type Schema } from '../server/schema.ts';

export interface PackProblem { capacity: number; items: { name: string; weight: number; value: number }[] }
export interface PackSolution { method: string; chosen: string[]; weight: number; value: number }

const PROBLEM: Schema = {
  type: 'object', required: ['capacity', 'items'], open: true,
  properties: {
    capacity: { type: 'integer', minimum: 1, maximum: 1_000_000 },
    items: {
      type: 'array', minItems: 1, maxItems: 500,
      items: {
        type: 'object', required: ['name', 'weight', 'value'],
        properties: { name: { type: 'string', minLength: 1, maxLength: 60 }, weight: { type: 'integer', minimum: 1, maximum: 1_000_000 }, value: { type: 'number', minimum: 0, maximum: 1e9 } },
      },
    },
  },
};

export function readProblem(text: string): PackProblem {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new HiveError('invalid_input', 'The problem is not valid JSON.'); }
  const problem = validate<PackProblem>(PROBLEM, raw, 'invalid_input', 'problem');
  if (new Set(problem.items.map((i) => i.name)).size !== problem.items.length) throw new HiveError('invalid_input', 'Every item needs its own name.');
  return problem;
}

const result = (p: PackProblem, method: string, chosen: number[]): PackSolution => ({
  method, chosen: chosen.sort((a, b) => a - b).map((i) => p.items[i]!.name),
  weight: chosen.reduce((s, i) => s + p.items[i]!.weight, 0), value: chosen.reduce((s, i) => s + p.items[i]!.value, 0),
});

const fill = (p: PackProblem, order: number[]): number[] => {
  let left = p.capacity;
  return order.filter((i) => p.items[i]!.weight <= left && ((left -= p.items[i]!.weight), true));
};

export const canSolveExactly = (p: PackProblem): boolean => p.capacity * p.items.length <= 20_000_000;

export function solve(p: PackProblem, method: string, seed: number): PackSolution {
  const all = p.items.map((_, i) => i);
  switch (method) {
    case 'densest first': return result(p, method, fill(p, all.sort((a, b) => p.items[b]!.value / p.items[b]!.weight - p.items[a]!.value / p.items[a]!.weight)));
    case 'most valuable first': return result(p, method, fill(p, all.sort((a, b) => p.items[b]!.value - p.items[a]!.value)));
    case 'shuffle and improve': {
      const random = rng(seed);
      let best: number[] = [];
      let bestValue = -1;
      let order = all;
      for (let round = 0; round < 4000; round++) {
        const next = [...order];
        if (round % 200 === 0) for (let i = next.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [next[i], next[j]] = [next[j]!, next[i]!]; }
        else { const i = Math.floor(random() * next.length); const j = Math.floor(random() * next.length); [next[i], next[j]] = [next[j]!, next[i]!]; }
        const chosen = fill(p, next);
        const value = chosen.reduce((s, i) => s + p.items[i]!.value, 0);
        if (value >= bestValue) { best = chosen; bestValue = value; order = next; }
      }
      return result(p, method, best);
    }
    case 'every combination': {
      if (!canSolveExactly(p)) throw new HiveError('limit_exceeded', 'This problem is too large to solve exactly.');
      const n = p.items.length;
      const best = new Float64Array(p.capacity + 1);
      const take = new Uint8Array(n * (p.capacity + 1));
      for (let i = 0; i < n; i++) {
        const { weight, value } = p.items[i]!;
        for (let c = p.capacity; c >= weight; c--) {
          const v = best[c - weight]! + value;
          if (v > best[c]!) { best[c] = v; take[i * (p.capacity + 1) + c] = 1; }
        }
      }
      const chosen: number[] = [];
      for (let i = n - 1, c = p.capacity; i >= 0; i--) if (take[i * (p.capacity + 1) + c]) { chosen.push(i); c -= p.items[i]!.weight; }
      return result(p, method, chosen);
    }
    default: throw new HiveError('invalid_input', `Unknown method "${method}".`);
  }
}

/** The value no solution can beat: fills the last gap with part of an item. */
export function upperBound(p: PackProblem): number {
  let left = p.capacity;
  let value = 0;
  for (const item of [...p.items].sort((a, b) => b.value / b.weight - a.value / a.weight)) {
    const part = Math.min(1, left / item.weight);
    value += part * item.value;
    left -= part * item.weight;
    if (left <= 0) break;
  }
  return value;
}

/** Recomputes a claimed solution from the problem itself. */
export function checkSolution(p: PackProblem, s: PackSolution): string | null {
  const items = new Map(p.items.map((i) => [i.name, i]));
  if (new Set(s.chosen).size !== s.chosen.length) return 'an item is packed twice';
  let weight = 0;
  let value = 0;
  for (const name of s.chosen) {
    const item = items.get(name);
    if (!item) return `"${name}" is not in the problem`;
    weight += item.weight; value += item.value;
  }
  if (weight > p.capacity) return `the weight ${weight} is over the limit of ${p.capacity}`;
  if (weight !== s.weight || Math.abs(value - s.value) > 1e-6) return 'the stated totals are wrong';
  return null;
}
