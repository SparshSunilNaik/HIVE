import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { VERSION } from '../../src/shared/contracts.ts';
import { hive, until, type Hive } from './helpers.ts';

let h: Hive;
before(async () => { h = await hive(4512); });
after(async () => { await h?.stop(); });
const inspect = (page: any, f: string) => page.evaluate(`(() => { const i = window.hiveStage.inspect(); return ${f}; })()`);
const start = async (template: string) => { const t = (await h.api('GET', '/templates')).find((v: any) => v.id === template); const m = await h.api('POST', '/missions', { template, objective: t.objective }); return h.api('POST', `/missions/${m.id}/start`, { planHash: m.planHash, scopes: m.requiredScopes }); };

test('the first visit explains the colony and offers a labelled demo', async () => {
  const { page, errors } = await h.open({ welcomed: false });
  const card = page.getByRole('region', { name: 'Welcome' });
  await card.waitFor();
  const text = await card.innerText();
  assert.match(text, /48 agents live here/); assert.match(text, /6 can work at once/); assert.match(text, /simulation/i);
  await card.getByRole('button', { name: 'Watch the demo' }).click();
  await page.locator('.now').getByText('Simulation').waitFor();
  assert.equal(await card.count(), 0);
  // The picture agrees with the server: the same agents work in the department of their task.
  await until(async () => (await inspect(page, 'i.working')) > 0, 'a working agent');
  const s = await h.api('GET', '/snapshot');
  const t = s.tasks.find((v: any) => v.state === 'running');
  if (t) assert.ok(await until(() => inspect(page, `i.at('${t.agentId}')?.department ?? null`), 'the agent at its place'));
  await page.reload();
  await page.locator('.now').waitFor();
  assert.equal(await card.count(), 0, 'the welcome is shown once');
  assert.deepEqual(errors, []);
});

test('agents and buildings open an inspector, by mouse and by keyboard', async () => {
  const { page } = await h.open();
  await until(() => inspect(page, 'i.agents === 48'), 'agents');
  await page.waitForTimeout(300);
  const roof = await inspect(page, `i.screen('library')`);
  const box = (await page.locator('.stage').boundingBox())!;
  await page.mouse.click(box.x + roof.x, box.y + roof.y);
  await page.getByRole('complementary', { name: 'Research Library' }).waitFor();
  await page.locator('.team a').first().click();
  await page.locator('.panel .who').waitFor();
  await page.getByRole('button', { name: 'Rename' }).click();
  await page.getByLabel('New name').fill('Captain Biscuit');
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Captain Biscuit' }).waitFor();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  // The list view reaches everyone without a mouse.
  await page.getByRole('button', { name: 'List' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Find' }).waitFor();
  await page.getByRole('searchbox').fill('Biscuit');
  await page.locator('.agent-row', { hasText: 'Captain Biscuit' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Captain Biscuit' }).waitFor();
});

test('zoom, pan and filters change the view and not the work', async () => {
  const { page } = await h.open();
  await until(() => inspect(page, 'i.agents === 48'), 'agents');
  const at = () => inspect(page, `i.screen('hall')`);
  const a = await at();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.locator('.stage').focus();
  await page.keyboard.press('ArrowRight');
  const b = await at();
  assert.notDeepEqual(a, b);
  await page.keyboard.press('0');
  assert.deepEqual(await at(), a);
  await page.getByRole('button', { name: 'Find' }).click();
  await page.locator('.filters select').first().selectOption('courier');
  await page.locator('.pad.wide [role=status]').waitFor();
  assert.match(await page.locator('.pad.wide [role=status]').innerText(), /^\d agents$/);
});

test('reduced motion keeps the colony still', async () => {
  const { page } = await h.open({ reducedMotion: 'reduce' });
  await until(() => inspect(page, 'i.agents === 48'), 'agents');
  await start('demo-festival').then((m) => until(async () => (await h.api('GET', `/missions/${m.id}`)).tasks.some((t: any) => t.state === 'succeeded'), 'progress').then(() => h.api('POST', `/missions/${m.id}/cancel`)));
  assert.equal(await inspect(page, 'i.moving'), 0);
});

test('a finished mission can be replayed, clearly marked, without touching the server', async () => {
  const m = await start('packing').catch(async () => { const t = (await h.api('GET', '/templates')).find((v: any) => v.id === 'packing'); const c = await h.api('POST', '/missions', { template: 'packing', objective: t.objective, inputs: t.sampleInputs }); return h.api('POST', `/missions/${c.id}/start`, { planHash: c.planHash, scopes: c.requiredScopes }); });
  await until(async () => (await h.api('GET', `/missions/${m.id}`)).mission.state === 'completed', 'mission');
  const events = async () => (await h.api('GET', `/missions/${m.id}/events`)).length;
  const recorded = await events();
  const { page } = await h.open({ path: `#/journal/${m.id}` });
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET') sent.push(`${r.method()} ${r.url()}`); });
  await page.getByText('Replay, not live').waitFor();
  await page.getByRole('button', { name: 'Pause' }).click().catch(() => {});
  const slider = page.getByRole('slider', { name: 'Position' });
  const end = Number(await slider.getAttribute('max'));
  await slider.fill(String(end));
  await page.locator('.replay-now').getByText(/is complete/).waitFor();
  await slider.fill('0');
  await page.getByText('Before the first event').waitFor();
  await page.getByRole('button', { name: 'Next event' }).click();
  await page.locator('.replay-now').getByText(/New mission/).waitFor();
  assert.deepEqual(sent, [], 'a replay only reads');
  assert.equal(await events(), recorded);
});

test('the emergency stop halts everything until it is lifted', async () => {
  const { page } = await h.open();
  const m = await start('demo-rush');
  await page.getByRole('button', { name: 'Stop all work' }).click();
  await page.getByRole('alert').getByText('Nothing runs until you lift it').waitFor();
  assert.equal((await h.api('GET', '/snapshot')).runtime.activeWorkers, 0);
  await page.getByRole('button', { name: 'Lift emergency stop' }).click();
  await until(async () => !(await h.api('GET', '/snapshot')).runtime.halted, 'lifted');
  await h.api('POST', `/missions/${m.id}/cancel`);
});

test('the page finds its way back after HIVE restarts', async () => {
  const { page } = await h.open();
  const m = await start('demo-festival');
  await h.restart();
  await page.getByText('The connection to HIVE is lost').waitFor({ state: 'detached', timeout: 15_000 });
  await until(async () => (await h.api('GET', `/missions/${m.id}`)).tasks.filter((t: any) => t.state === 'succeeded').length > 1, 'the mission to go on');
  await page.locator('.now').getByText(/[1-9]\d* of 24 tasks/).waitFor();
  await h.api('POST', `/missions/${m.id}/cancel`);
});

test('the settings name the version and lead to all license texts', async () => {
  const { page } = await h.open({ path: '#/settings' });
  await page.getByText(`HIVE ${VERSION}, `).waitFor();
  for (const [name, words] of [['Apache License 2.0', 'Apache License'], ['MIT License', 'Jason Miller'], ['Jersey 15', 'SIL OPEN FONT LICENSE'], ['Atkinson Hyperlegible Next', 'SIL OPEN FONT LICENSE']] as const) {
    const link = await page.getByRole('link', { name, exact: true }).getAttribute('href');
    const r = await page.request.get(`${h.url}${link}`);
    assert.equal(r.status(), 200, name);
    assert.ok((await r.text()).includes(words), name);
  }
});
