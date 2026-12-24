import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { hive, until, type Hive } from './helpers.ts';

let h: Hive;
before(async () => { h = await hive(4511); });
after(async () => { await h?.stop(); });

test('a person can create, review, start, read and export a mission', async () => {
  const { page, errors, foreign } = await h.open();
  await page.getByRole('link', { name: 'New mission' }).click();
  await page.getByRole('link', { name: /Find the best way to pack/ }).click();
  await page.getByRole('button', { name: 'Make a plan' }).click();
  await page.getByRole('heading', { name: 'Ready when you are' }).waitFor();
  // Nothing has run yet, and starting needs the listed permissions.
  const id = page.url().split('/').at(-1)!;
  assert.equal((await h.api('GET', `/missions/${id}`)).mission.state, 'planned');
  const box = page.getByRole('checkbox').first();
  await box.uncheck();
  assert.ok(await page.getByRole('button', { name: 'Start mission' }).isDisabled());
  await box.check();
  await page.getByRole('button', { name: 'Start mission' }).click();
  await page.getByRole('link', { name: 'Read the result' }).click();
  await page.locator('.paper h2').first().waitFor();
  assert.match(await page.locator('.result aside').innerText(), /Verified by code/);
  const wait = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Markdown' }).click();
  const file = await wait;
  assert.match(readFileSync((await file.path())!, 'utf8'), /What was checked/);
  await page.getByRole('tab', { name: 'Plan' }).click();
  await page.locator('.node').first().click();
  await page.locator('.task-detail h2').waitFor();
  await page.getByRole('tab', { name: 'Checks' }).click();
  await page.locator('.checks li').first().waitFor();
  await page.getByRole('tab', { name: 'Files' }).click();
  await page.locator('.files tbody tr').nth(4).waitFor();
  assert.deepEqual(errors, []);
  assert.deepEqual(foreign, [], 'the page loads nothing from other sites');
});

test('the owner approves a waiting task in the browser', async () => {
  const { page } = await h.open({ path: '#/new/compare' });
  await page.getByText('Rules, checks and limits').click();
  await page.getByText('Ask me before the final text is written').click();
  await page.getByRole('button', { name: 'Make a plan' }).click();
  await page.getByRole('button', { name: 'Start mission' }).click();
  await page.getByRole('link', { name: 'Decide' }).click();
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.locator('.mission-head').getByText('Completed').waitFor();
  // Scripted answers are never sold as the work of a model.
  await page.locator('.mission-head').getByText('Simulation').waitFor();
});

test('pause, resume, cancel and delete work from the page', async () => {
  const { page } = await h.open({ path: '#/new/demo-festival' });
  await page.getByRole('button', { name: 'Make a plan' }).click();
  await page.getByRole('button', { name: 'Start mission' }).click();
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.locator('.now').getByText('Paused').waitFor();
  await page.getByRole('button', { name: 'Resume' }).click();
  await page.locator('.now').getByText('Running').waitFor();
  await page.locator('.now h2 a').click();
  await page.getByRole('button', { name: 'Cancel mission' }).click();
  await page.getByRole('button', { name: 'Delete mission' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await page.waitForURL(/#\/missions$/);
  await page.locator('.mission-list').getByText('The lantern festival').waitFor({ state: 'detached' });
});

test('text from a mission can never become markup', async () => {
  const bad = '<img src=x onerror="document.title=\'owned\'"> **bold** <script>document.title="owned"</script>';
  const m = await h.api('POST', '/missions', { objective: bad, title: bad.slice(0, 100), template: 'packing', inputs: (await h.api('GET', '/templates')).find((t: any) => t.id === 'packing').sampleInputs });
  await h.api('POST', `/missions/${m.id}/start`, { planHash: m.planHash, scopes: m.requiredScopes });
  await until(async () => (await h.api('GET', `/missions/${m.id}`)).mission.state === 'completed', 'mission');
  const { page } = await h.open({ path: `#/missions/${m.id}` });
  await page.locator('.paper blockquote').waitFor();
  assert.equal(await page.locator('.paper img, .paper script').count(), 0);
  assert.match(await page.locator('.paper').innerText(), /<img src=x/);
  assert.doesNotMatch(await page.title(), /owned/);
});

test('the laboratory runs an experiment and reports what it found', async () => {
  const { page } = await h.open({ path: '#/laboratory' });
  await page.locator('.suites li', { hasText: 'competing agents' }).getByRole('button', { name: 'Run' }).click();
  await page.getByRole('heading', { name: 'What this shows' }).waitFor({ timeout: 20_000 });
  assert.match(await page.locator('.report').innerText(), /10 of 10/);
});
