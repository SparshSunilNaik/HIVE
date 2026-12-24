import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Lab } from '../../src/server/lab.ts';
import { setup, until } from './helpers.ts';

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
