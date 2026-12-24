import { HiveError } from '../server/errors.ts';

/** Evaluates arithmetic with its own parser. Never uses eval. */
export function calculate(expression: string): number {
  const tokens = expression.replace(/[×x]/g, '*').replace(/÷/g, '/').replace(/,(?=\d{3})/g, '').match(/\d+\.?\d*|\.\d+|[-+*/^()%]|\S/g) ?? [];
  let at = 0;
  const bad = () => new HiveError('invalid_input', 'This is not an arithmetic expression that HIVE can read.');
  const atom = (): number => {
    const t = tokens[at++];
    if (t === '(') { const v = sum(); if (tokens[at++] !== ')') throw bad(); return v; }
    if (t === '-') return -power();
    if (t === '+') return power();
    if (t === undefined || !/^[\d.]+$/.test(t)) throw bad();
    return Number(t);
  };
  const power = (): number => { const base = atom(); if (tokens[at] === '^') { at++; return base ** power(); } return base; };
  const product = (): number => {
    let v = power();
    for (;;) {
      const t = tokens[at];
      if (t === '*') { at++; v *= power(); } else if (t === '/') { at++; v /= power(); } else if (t === '%') { at++; v %= power(); } else return v;
    }
  };
  function sum(): number {
    let v = product();
    for (;;) {
      if (tokens[at] === '+') { at++; v += product(); } else if (tokens[at] === '-') { at++; v -= product(); } else return v;
    }
  }
  if (tokens.length > 200) throw bad();
  const value = sum();
  if (at !== tokens.length || !Number.isFinite(value)) throw bad();
  return value;
}

/** Finds the expression in a purely arithmetic question such as "What is 12 * (3 + 4)?" */
export function arithmeticIn(objective: string): string | null {
  const bare = objective.trim().replace(/^(what('s| is)|calculate|compute|work out|how much is)\s+/i, '').replace(/[?=.\s]+$/, '');
  if (!/\d/.test(bare) || !/^[\d\s.,+\-*/x×÷^()%]+$/.test(bare) || !/[+\-*/x×÷^%]/.test(bare)) return null;
  try { calculate(bare); return bare; } catch { return null; }
}
