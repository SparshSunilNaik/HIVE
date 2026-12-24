// Faults found by the audit of 0.9.0-rc.1. Each test failed on that version.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { CreateMission } from '../../src/shared/contracts.ts';
import type { Engine } from '../../src/server/engine.ts';
import { setup } from './helpers.ts';

const J = JSON.stringify;
const LONG = J({ text: 'A result that is long enough to satisfy the eighty character minimum that the write task has, surely.' });
const verdict = (v: string): string => J({ verdict: v, issues: v === 'pass' ? [] : ['A problem.'] });

/** An engine whose scripted model counts as a real one, so that outcomes are judged as in a live mission. */
function live(t: TestContext, options: Parameters<typeof setup>[1]) {
  const s = setup(t, options);
  Object.defineProperty(s.provider, 'id', { value: 'ollama' });
  return s;
}
async function begin(engine: Engine, request: CreateMission): Promise<string> {
  const m = await engine.create(request);
  engine.start(m.id, m.planHash!, m.requiredScopes);
  return m.id;
}
const document = (engine: Engine, id: string): string => engine.store.content(id, engine.detail(id).artifacts.findLast((a) => a.kind === 'deliverable')!.id).text;

test('a replaced check that rejects the work does not leave the mission stuck', async (t) => {
  let n = 0;
  const { engine } = live(t, { reply: (r) => (r.schemaName === 'critique' ? (++n <= 3 ? 'not json' : n === 4 ? verdict('fail') : verdict('pass')) : LONG) });
  const id = await begin(engine, { objective: 'Name a good book', strategy: 'direct', acceptance: ['is clear'] });
  const m = await engine.finished(id);
  assert.equal(m.state, 'completed');
  assert.equal(m.outcome, 'reviewed');
  assert.equal(m.usage.replans, 2);
});

test('a fault while storing a result fails the task instead of leaving it running', async (t) => {
  const { engine } = live(t, { reply: () => LONG });
  const put = engine.store.putArtifact.bind(engine.store);
  engine.store.putArtifact = (a, expected) => { if (a.kind === 'result') throw new Error('disk trouble'); return put(a, expected); };
  const m = await engine.finished(await begin(engine, { objective: 'Name a good book', strategy: 'direct' }));
  assert.equal(m.state, 'failed');
  assert.equal(engine.runtime().activeWorkers, 0);
});

test('meeting a word limit is not evidence from sources', async (t) => {
  const { engine } = live(t, { reply: () => LONG });
  const m = await engine.finished(await begin(engine, { objective: 'Name a good book', strategy: 'direct', acceptance: ['at most 100 words'] }));
  assert.equal(m.outcome, 'unverified');
});

test('an undecided final check makes the result disputed, and an early comment on a draft does not', async (t) => {
  for (const [draft, final, expected] of [['pass', 'uncertain', 'disputed'], ['uncertain', 'uncertain', 'disputed'], ['fail', 'pass', 'reviewed'], ['pass', 'fail', 'disputed']] as const) {
    const { engine } = live(t, { reply: (r) => (r.schemaName === 'critique' ? verdict(/Challenge the draft/.test(r.prompt) ? draft : final) : LONG) });
    const id = await begin(engine, { objective: 'Name a good book', strategy: 'pipeline', budget: { maxReplans: 0 } });
    assert.equal((await engine.finished(id)).outcome, expected, `${draft}, then ${final}`);
    if (draft === 'fail') assert.match(document(engine, id), /comments on drafts/i);
  }
});
