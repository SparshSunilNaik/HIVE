import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guardAvailable } from '../../src/harness/guard.ts';
import { DEFAULT_SETTINGS } from '../../src/shared/contracts.ts';
import { Lab } from '../../src/server/lab.ts';
import { scriptedModel } from '../support/scripted-model.ts';
import { setup, until } from './helpers.ts';
import { FAKE } from './projects.ts';

test('the experiment about crashes counts retries and finishes every mission', async (t) => {
  const { engine } = setup(t);
  const lab = new Lab(engine);
  await lab.start('failures', 1);
  await until(() => !lab.running, 20_000);
  const e = lab.list()[0]!;
  assert.deepEqual([e.state, e.mode, e.results.length], ['completed', 'simulation', 4]);
  const [none, , third, twice] = e.results;
  assert.equal(none!.retries, 0);
  assert.ok(third!.retries > 0 && twice!.retries === third!.retries * 2, `${third!.retries} and ${twice!.retries}`);
  assert.ok(e.results.every((c) => c.completed === 1));
  assert.match(e.findings.at(-1)!, /Every mission was still completed/);
});

test('the experiment with coding tools never starts one that is off or uses an account', async (t) => {
  const { engine } = setup(t);
  const lab = new Lab(engine);
  await assert.rejects(lab.start('coding'), /Turn on a coding tool/);
  engine.saveSettings({ ...engine.settings, harnesses: { ...engine.settings.harnesses, claude: { ...engine.settings.harnesses.claude, enabled: true, source: 'account' } } });
  await assert.rejects(lab.start('coding'), /with the model of HIVE/);
  assert.equal(engine.runtime().hold, null);
});

test('a tool that uses up its runs counts as "not solved", and the experiment goes on', { skip: guardAvailable() ? false : 'needs the macOS sandbox' }, async (t) => {
  const m = await scriptedModel(() => ({ text: 'unused' }));
  t.after(() => m.close());
  // The stand-in looks for another mistake than the one in the sample project, so every run ends with an error.
  const { engine } = setup(t, { provider: undefined, settings: { provider: 'openai', openaiUrl: m.url, defaultModel: 'scripted', harnesses: { ...DEFAULT_SETTINGS.harnesses, claude: { ...DEFAULT_SETTINGS.harnesses.claude, enabled: true, model: 'fix', path: FAKE } } } });
  const lab = new Lab(engine);
  await lab.start('coding', 1);
  await until(() => !lab.running, 30_000);
  const e = lab.list()[0]!;
  assert.equal(e.state, 'completed', e.error ?? '');
  assert.deepEqual(e.results.map((c) => [c.correct, c.completed, c.jobs, c.toolRuns]), [[0, 0, 1, 3]]);
  assert.match(e.findings[0]!, /no working change after 3 runs/);
});
