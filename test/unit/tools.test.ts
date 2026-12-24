import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ROLE_IDS, rolePopulation } from '../../src/shared/roles.ts';
import { agentName } from '../../src/shared/names.ts';
import { matches, runChecks } from '../../src/server/check.ts';
import { splitText, suggestStrategy } from '../../src/server/plans.ts';
import { fairShares } from '../../src/server/prompt.ts';
import { TEMPLATES } from '../../src/server/templates.ts';
import { arithmeticIn, calculate } from '../../src/tools/calc.ts';
import { parseCsv } from '../../src/tools/csv.ts';
import { ToolPool } from '../../src/tools/pool.ts';
import { TOOLS } from '../../src/tools/registry.ts';
import { setup } from './helpers.ts';

test('arithmetic is parsed, not evaluated, and plain sums use one agent and no model', async (t) => {
  assert.equal(calculate('12 * (3 + 4) - 2^3^2 / 4').text, '-44');
  assert.equal(calculate('-3 + 1,000').text, '997');
  for (const bad of ['process.exit()', '1 +', '(2', '1/0', 'a*2']) assert.throws(() => calculate(bad), Error, bad);
  assert.equal(arithmeticIn('What is 17 * 23?'), '17 * 23');
  assert.equal(arithmeticIn('Plan 3 days in Rome'), null);
  const { engine } = setup(t);
  const m = await engine.create({ objective: 'What is 17 * 23?' });
  assert.deepEqual([m.strategy, m.mode, engine.detail(m.id).tasks.length], ['direct', 'deterministic', 2]);
  engine.start(m.id, m.planHash!, m.requiredScopes);
  const done = await engine.finished(m.id);
  assert.equal(done.outcome, 'verified');
  assert.match(engine.store.content(m.id, engine.store.artifacts(m.id).at(-1)!.id).text, /391/);
});

test('strategy suggestions stay small for small questions', () => {
  assert.equal(suggestStrategy('What is the capital of Peru?', []), 'direct');
  assert.equal(suggestStrategy('Compare tabs and spaces', []), 'competing');
  assert.equal(suggestStrategy('Summarise', [{ name: 'a', mediaType: '', text: 'x'.repeat(9000) }]), 'map_reduce');
  assert.equal(suggestStrategy('Summarise', [{ name: 'a', mediaType: '', text: 'x'.repeat(90_000) }]), 'hierarchical');
});

test('texts split into parts that cover them exactly once', () => {
  const text = 'One sentence here. '.repeat(700);
  const parts = splitText(text, 1000);
  assert.equal(parts.map(([a, b]) => text.slice(a, b)).join(''), text);
  assert.ok(parts.every(([a, b]) => b - a <= 1000 && b > a));
});

test('csv handles quotes, line breaks and gaps', () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, ""y""","1\n2"\r\n,3\n'), [['a', 'b'], ['x, "y"', '1\n2'], ['', '3']]);
});

test('an independent check catches a wrong table, a wrong packing and an invented quote', () => {
  const inputs = { t: 'n\n1\n2\n3\n', p: '{"capacity":10,"items":[{"name":"a","weight":6,"value":5},{"name":"b","weight":6,"value":5}]}' };
  const ctx = (content: unknown) => ({ inputs, workspace: null, results: [{ key: 'x', title: 'x', content: JSON.stringify(content) }] });
  const good = TOOLS.csv_profile!.run({ input: 't', from: 0, to: 3 }, ctx({})).data as any;
  assert.equal(TOOLS.csv_recompute!.run({ input: 't' }, ctx(good)).verdict, 'pass');
  good.columns[0].sum = 7;
  assert.equal(TOOLS.csv_recompute!.run({ input: 't' }, ctx(good)).verdict, 'fail');
  assert.equal(TOOLS.pack_judge!.run({ input: 'p' }, ctx({ method: 'x', chosen: ['a', 'b'], weight: 12, value: 10 })).verdict, 'fail');
  const produced = { mediaType: '', content: JSON.stringify({ findings: [{ claim: 'c', quote: 'the cat sat on' }, { claim: 'd', quote: 'the dog ran off' }] }) };
  const [record] = runChecks([{ kind: 'quotes_in_source' }], produced, [{ name: 's', text: 'Here the cat\nsat on the mat.' }]);
  assert.equal(record!.verdict, 'pass');
  assert.match(record!.detail, /1 was removed/);
  assert.equal(JSON.parse(produced.content).findings.length, 1);
  assert.throws(() => TOOLS.csv_profile!.run({ input: 'other', from: 0, to: 1 }, ctx({})), /may not read/);
  const cite = (text: string) => TOOLS.check_citations!.run({}, { inputs: {}, workspace: null, results: [{ key: 'e', title: '', content: '{"evidence":[{"id":"F1"}]}' }, { key: 'w', title: '', content: text }] }).verdict;
  assert.deepEqual([cite('True [F1].'), cite('False [F2].'), cite('None.')], ['pass', 'fail', 'fail']);
});

test('known answers match whole words and numbers', () => {
  assert.ok(matches('Energy fell by **5,500 kWh** a month.', '5500'));
  assert.ok(!matches('It was 55000.', '5500'));
  assert.ok(matches('27 of 35 workers', '27 of 35'));
});

test('a tool that hangs is stopped, and the pool recovers', async (t) => {
  const pool = new ToolPool(50);
  t.after(() => pool.close());
  const context = { inputs: {}, results: [], workspace: null };
  const c = new AbortController();
  setTimeout(() => c.abort(), 100);
  const from = Date.now();
  await assert.rejects(pool.run('count_primes', { from: 0, to: 1e9 }, context, c.signal));
  assert.ok(Date.now() - from < 1000);
  assert.deepEqual(((await pool.run('count_primes', { from: 0, to: 100 }, context, new AbortController().signal)).data as any).count, 25);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(pool.size, 0, 'idle threads end');
});

test('populations, names and context shares add up', () => {
  for (const n of [10, 11, 48, 137, 1000, 2000]) {
    const p = rolePopulation(n);
    assert.equal(ROLE_IDS.reduce((s, r) => s + p[r], 0), n);
    assert.ok(ROLE_IDS.every((r) => p[r] >= 1));
  }
  assert.equal(new Set(Array.from({ length: 2000 }, (_, i) => agentName(i))).size, 2000);
  assert.deepEqual(fairShares([10, 500, 900], 1000), [10, 495, 495].map((v, i) => (i === 1 ? 495 : v)));
});

test('every template with samples makes a sound plan', async (t) => {
  const { engine } = setup(t);
  for (const x of TEMPLATES.filter((v) => v.needs !== 'folder')) {
    const m = await engine.create({ objective: x.objective, template: x.id, inputs: x.sampleInputs });
    assert.ok(['planned', 'planning'].includes(m.state), x.id);
    if (m.state === 'planned') assert.equal(m.mode === 'simulation', x.mode !== 'deterministic', x.id);
  }
});
