import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { hive, type Hive } from './helpers.ts';

/** A stand-in for Claude Code that follows a script. No model and no account is used. */
const FAKE = resolve(import.meta.dirname, '../support/fake-tool/claude');
let h: Hive;
before(async () => { h = await hive(4514); });
after(async () => { await h?.stop(); });

/** Three small files in a new temporary folder. The system clears that folder, so this test deletes nothing. */
function garden(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'hive-e2e-project-')));
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}\n');
  writeFileSync(join(dir, 'sum.js'), 'export const add = (a, b) => a - b;\n');
  writeFileSync(join(dir, 'check.js'), "import assert from 'node:assert';\nimport { add } from './sum.js';\nassert.equal(add(2, 3), 5);\n");
  return dir;
}

test('the owner turns a tool on, lets it change a copy, and saves the patch', async () => {
  const project = garden();
  await h.api('PUT', '/settings', { harnesses: { ...(await h.api('GET', '/snapshot')).settings.harnesses, claude: { enabled: false, source: 'local', model: 'fix', path: FAKE, slots: 1, timeoutMinutes: 5 } } });
  const { page, errors, foreign } = await h.open({ path: '#/settings' });
  const card = page.locator('.tool-list > li', { hasText: 'Claude Code' });
  await card.getByText('Let missions use Claude Code').click();
  await card.getByText('My Claude Code account').click();
  await card.getByText('HIVE cannot see how much is left').waitFor();

  await page.evaluate(() => { location.hash = '#/new/change'; });
  await page.getByLabel('Objective').fill('Fix the add function');
  await page.getByLabel(/^Folder/).fill(project);
  await page.getByLabel(/^Test command/).fill('node check.js');
  await page.getByRole('button', { name: 'Make a plan' }).click();
  await page.getByRole('heading', { name: 'Ready when you are' }).waitFor();
  // Work that may cost money needs a tick by hand.
  const start = page.getByRole('button', { name: 'Start mission' });
  assert.ok(await start.isDisabled());
  assert.match(await page.locator('.scopes').innerText(), /node check\.js/);
  await page.getByRole('checkbox', { name: /Let Claude Code do tasks/ }).check();
  await start.click();
  await page.getByRole('link', { name: 'Read the result' }).click({ timeout: 30_000 });
  await page.locator('.mission-head').getByText('Tested').waitFor();
  const wait = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save the patch' }).click();
  assert.match(readFileSync((await (await wait).path())!, 'utf8'), /\+export const add = \(a, b\) => a \+ b;/);
  assert.match(readFileSync(join(project, 'sum.js'), 'utf8'), /a - b/, 'the project itself is unchanged');
  await page.locator('.paper').getByText(/Your project was not changed/).waitFor();
  assert.deepEqual([errors, foreign], [[], []]);
});

test('a request of a program is shown, and the owner decides', async () => {
  const key = readFileSync(join(h.dir, 'client-key'), 'utf8').trim();
  const v1 = async (method: string, path: string, body?: object) => (await fetch(`${h.url}/api/v1${path}`, { method, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'x-hive-client': 'Test Script' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json() as Promise<any>;
  const { page } = await h.open();
  const [a, b] = [await v1('POST', '/missions', { objective: 'Compare two kettles', strategy: 'direct' }), await v1('POST', '/missions', { objective: 'Compare two teapots', strategy: 'direct' })];
  for (const m of [a, b]) await v1('POST', `/missions/${m.id}/start`, { plan_hash: m.plan_hash });
  await page.locator('.alert', { hasText: 'Test Script asks to start "Compare two kettles' }).getByRole('link').click();
  await page.getByText('asks you to start this mission').waitFor();
  await page.getByRole('button', { name: 'Start mission' }).click();
  await page.waitForURL(/#\/colony$/);
  await page.evaluate((id) => { location.hash = `#/missions/${id}`; }, b.id);
  await page.getByRole('button', { name: 'Decline' }).click();
  await page.locator('.mission-head').getByText('Cancelled').waitFor();
  assert.equal((await v1('GET', `/missions/${b.id}`)).state, 'cancelled');
});

test('the form explains its suggestion, and the settings explain how to connect', async () => {
  const { page } = await h.open({ path: '#/new' });
  await page.getByLabel(/Your objective/).fill('Compare a wiki with a shared document for our team');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.locator('.advice').getByText('You compare things').waitFor();
  await page.evaluate(() => { location.hash = '#/settings'; });
  const other = page.locator('#other-programs');
  await other.getByText('Codex', { exact: true }).click();
  await other.getByText('[mcp_servers.hive]').waitFor();
  assert.doesNotMatch(await other.innerText(), new RegExp(readFileSync(join(h.dir, 'client-key'), 'utf8').trim()));
});
