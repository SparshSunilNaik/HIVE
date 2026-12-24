import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { AxeBuilder } from '@axe-core/playwright';
import { hive, until, type Hive } from './helpers.ts';

let h: Hive; let done = '';
before(async () => {
  h = await hive(4513);
  const t = (await h.api('GET', '/templates')).find((v: any) => v.id === 'packing');
  const m = await h.api('POST', '/missions', { template: 'packing', objective: t.objective, inputs: t.sampleInputs });
  await h.api('POST', `/missions/${m.id}/start`, { planHash: m.planHash, scopes: m.requiredScopes });
  await until(async () => (await h.api('GET', `/missions/${m.id}`)).mission.state === 'completed', 'mission');
  done = m.id;
});
after(async () => { await h?.stop(); });

const routes = () => ['#/colony', '#/colony/place/hall', '#/missions', `#/missions/${done}`, `#/missions/${done}/plan`, `#/missions/${done}/budget`, '#/new', '#/new/documents', '#/agents', '#/laboratory', '#/journal', `#/journal/${done}`, '#/settings'];

test('no view has a serious accessibility fault', async () => {
  const { page } = await h.open({ reducedMotion: 'reduce' });
  const faults: string[] = [];
  for (const r of routes()) {
    await page.evaluate((p) => { location.hash = p; }, r);
    await page.waitForTimeout(250);
    const { violations } = await new AxeBuilder({ page }).analyze();
    for (const v of violations) if (v.impact === 'serious' || v.impact === 'critical') faults.push(`${r} ${v.id}: ${v.nodes.slice(0, 2).map((n) => n.target).join(' ')}`);
  }
  assert.deepEqual(faults, []);
});

for (const [name, viewport] of [['phone', { width: 390, height: 844 }], ['small laptop', { width: 1024, height: 640 }]] as const) {
  test(`every view fits on a ${name}`, async () => {
    const { page, errors } = await h.open({ viewport });
    for (const r of routes()) {
      await page.evaluate((p) => { location.hash = p; }, r);
      await page.waitForTimeout(150);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(wide <= 0, `${r} is ${wide}px too wide`);
    }
    assert.deepEqual(errors, []);
  });
}

test('without the key the page explains how to get in', async () => {
  const context = await h.browser.newContext();
  const page = await context.newPage();
  await page.goto(h.url);
  await page.getByRole('heading', { name: 'The gate is closed' }).waitFor();
  assert.match(await page.locator('body').innerText(), /npm run open/);
  await page.getByLabel(/paste the key/).fill(h.key);
  await page.getByRole('button', { name: 'Open the gate' }).click();
  await page.locator('.top').waitFor();
  assert.deepEqual(await context.cookies(), [], 'HIVE sets no cookies');
});

test('the key leaves the address bar and settings survive a reload', async () => {
  const { page } = await h.open({ path: '#/settings' });
  assert.doesNotMatch(page.url(), /key=/);
  await page.getByText('Night', { exact: true }).click();
  const field = page.getByLabel(/^Workers/);
  await field.fill('99'); await field.blur();
  await page.getByText('Enter a whole number from 1 to 16.').waitFor();
  await field.fill('4'); await field.blur();
  await until(async () => (await h.api('GET', '/snapshot')).settings.maxWorkers === 4, 'saved');
  await page.reload();
  await page.getByLabel(/^Workers/).waitFor();
  assert.equal(await page.getByLabel(/^Workers/).inputValue(), '4');
  assert.equal((await h.api('GET', '/snapshot')).settings.appearance.time, 'night');
});

test('a website cannot replace the saved key with a made-up one', async () => {
  const { page } = await h.open();
  // The page looks at the new key and then loads itself again.
  const loaded = page.waitForEvent('load');
  await page.goto(`${h.url}/#key=${'A'.repeat(43)}`);
  await loaded;
  await page.getByRole('link', { name: 'New mission' }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('hive.key')), h.key);
  assert.doesNotMatch(page.url(), /key=/);
});

test('endlessly nested text from a model does not break the page', async () => {
  const t = (await h.api('GET', '/templates')).find((v: any) => v.id === 'packing');
  const m = await h.api('POST', '/missions', { template: 'packing', objective: `${'>'.repeat(3900)} pack well`, inputs: t.sampleInputs });
  await h.api('POST', `/missions/${m.id}/start`, { planHash: m.planHash, scopes: m.requiredScopes });
  await until(async () => (await h.api('GET', `/missions/${m.id}`)).mission.state === 'completed', 'mission');
  const { page, errors } = await h.open({ path: `#/missions/${m.id}` });
  await page.locator('.paper blockquote').first().waitFor();
  assert.deepEqual(errors, []);
});
