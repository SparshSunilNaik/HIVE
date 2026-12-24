import { HiveError } from '../server/errors.ts';

/** A number as a fraction of whole numbers in lowest terms, with a positive denominator. No digit is ever rounded. */
interface Exact { n: bigint; d: bigint }
export interface Answer { text: string; exact: boolean }

const MAX_BITS = 20_000;
const bad = (why = 'This is not an arithmetic expression that HIVE can read.') => new HiveError('invalid_input', why);
const abs = (v: bigint): bigint => (v < 0n ? -v : v);
const bits = (v: bigint): number => abs(v).toString(16).length * 4;

function make(n: bigint, d: bigint): Exact {
  if (d === 0n) throw bad('This divides by zero.');
  let a = abs(n);
  let b = abs(d);
  while (b) [a, b] = [b, a % b];
  const sign = d < 0n ? -1n : 1n;
  const out = { n: (sign * n) / (a || 1n), d: (sign * d) / (a || 1n) };
  if (bits(out.n) > MAX_BITS || bits(out.d) > MAX_BITS) throw bad('The numbers become too large.');
  return out;
}
function read(token: string): Exact {
  const parts = /^(\d*)(?:\.(\d*))?$/.exec(token);
  if (!parts || token === '.') throw bad();
  const digits = parts[2] ?? '';
  return make(BigInt((parts[1] ?? '') + digits || '0'), 10n ** BigInt(digits.length));
}
function power(base: Exact, exponent: Exact): Exact {
  if (exponent.d !== 1n) throw bad('HIVE computes powers with whole exponents only.');
  const times = abs(exponent.n);
  if (times * BigInt(Math.max(bits(base.n), bits(base.d))) > BigInt(MAX_BITS) && (abs(base.n) > 1n || base.d > 1n)) throw bad('The numbers become too large.');
  const up = base.n ** times;
  const down = base.d ** times;
  return exponent.n < 0n ? make(down, up) : make(up, down);
}

/** Evaluates arithmetic exactly, with its own parser. Never uses eval, and never floating-point numbers. */
export function calculate(expression: string): Answer {
  const tokens = expression.replace(/[×x]/g, '*').replace(/÷/g, '/').replace(/,(?=\d{3})/g, '').match(/\d+\.?\d*|\.\d+|[-+*/^()%]|\S/g) ?? [];
  if (tokens.length > 200) throw bad();
  let at = 0;
  const atom = (): Exact => {
    const t = tokens[at++];
    if (t === '(') { const v = sum(); if (tokens[at++] !== ')') throw bad(); return v; }
    if (t === '-') { const v = raised(); return { n: -v.n, d: v.d }; }
    if (t === '+') return raised();
    if (t === undefined) throw bad();
    return read(t);
  };
  const raised = (): Exact => { const base = atom(); if (tokens[at] === '^') { at++; return power(base, raised()); } return base; };
  const product = (): Exact => {
    let v = raised();
    for (;;) {
      const t = tokens[at];
      if (t !== '*' && t !== '/' && t !== '%') return v;
      at++;
      const w = raised();
      if (t === '*') v = make(v.n * w.n, v.d * w.d);
      else {
        const q = make(v.n * w.d, v.d * w.n);
        // The remainder has the sign of the first number.
        v = t === '/' ? q : make(v.n * w.d - (q.n / q.d) * w.n * v.d, v.d * w.d);
      }
    }
  };
  function sum(): Exact {
    let v = product();
    for (;;) {
      const t = tokens[at];
      if (t !== '+' && t !== '-') return v;
      at++;
      const w = product();
      v = make(v.n * w.d + (t === '+' ? 1n : -1n) * w.n * v.d, v.d * w.d);
    }
  }
  const value = sum();
  if (at !== tokens.length) throw bad();
  return write(value);
}

/** Writes a fraction as a decimal number. One that never ends is rounded to 15 places and marked. */
function write({ n, d }: Exact): Answer {
  const sign = n < 0n ? '-' : '';
  const size = abs(n);
  let rest = d;
  let twos = 0;
  let fives = 0;
  while (rest % 2n === 0n) { rest /= 2n; twos++; }
  while (rest % 5n === 0n) { rest /= 5n; fives++; }
  const exact = rest === 1n && Math.max(twos, fives) <= 60;
  const places = exact ? Math.max(twos, fives) : 15;
  const scaled = (size * 10n ** BigInt(places) * 2n + (exact ? 0n : d)) / (d * 2n);
  const digits = scaled.toString().padStart(places + 1, '0');
  const whole = digits.slice(0, digits.length - places);
  return { text: sign + (places ? `${whole}.${digits.slice(-places)}` : whole), exact };
}

/** Finds the expression in a purely arithmetic question such as "What is 12 * (3 + 4)?" */
export function arithmeticIn(objective: string): string | null {
  const bare = objective.trim().replace(/^(what('s| is)|calculate|compute|work out|how much is)\s+/i, '').replace(/[?=.\s]+$/, '');
  if (!/\d/.test(bare) || !/^[\d\s.,+\-*/x×÷^()%]+$/.test(bare) || !/[+\-*/x×÷^%]/.test(bare)) return null;
  try { calculate(bare); return bare; } catch { return null; }
}
