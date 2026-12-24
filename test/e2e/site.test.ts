import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { AxeBuilder } from '@axe-core/playwright';
import type { Browser, BrowserContextOptions, Page } from 'playwright';
import { buildSite, serveSite } from '../../scripts/build-site.ts';
import { VERSION } from '../../src/shared/contracts.ts';
import { ENGINE, SHIFT, launch } from './browsers.ts';
import { until } from './helpers.ts';

// The public website, served below /HIVE/ as GitHub Pages would. HIVE_SITE tests a published copy instead, such as https://sparshsunilnaik.github.io/HIVE/
const PORT = 4516 + SHIFT;
const ADDRESS = process.env.HIVE_SITE ?? `http://127.0.0.1:${PORT}/HIVE/`;
let browser: Browser;
let stop: () => Promise<void>;
before(async () => { if (!process.env.HIVE_SITE) { await buildSite(); stop = await serveSite(PORT); } browser = await launch(); });
after(async () => { await browser?.close(); await stop?.(); });

async function open(o: BrowserContextOptions = {}): Promise<{ page: Page; bad: string[] }> {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, ...o })).newPage();
  page.setDefaultTimeout(8000);
  const bad: string[] = [];
  page.on('pageerror', (e) => bad.push(String(e)));
  page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
  page.on('request', (r) => { if (!r.url().startsWith(ADDRESS) && !/^(data|blob):/.test(r.url())) bad.push(`foreign: ${r.url()}`); });
  await page.goto(ADDRESS);
  return { page, bad };
}
const step = (page: Page) => page.locator('#seek').inputValue().then(Number);

test(`the website plays the recording to its end and loads nothing from elsewhere (${ENGINE})`, async () => {
  const { page, bad } = await open();
  await page.evaluate(async () => { for (const i of document.images) i.loading = 'eager'; await Promise.all([...document.images].map((i) => i.decode())); });
  await page.locator('#village').scrollIntoViewIfNeeded();
  await until(async () => (await step(page)) > 3, 'the recording to move');
  await page.getByRole('button', { name: 'Pause' }).click();
  const at = await step(page);
  await page.waitForTimeout(500);
  assert.equal(await step(page), at, 'a pause holds the recording');
  await page.getByRole('button', { name: 'Skip to the result' }).click();
  await page.getByText('24 of 24 tasks done').waitFor();
  assert.equal(await page.locator('#result').getByText('What was checked').isVisible(), true);
  assert.ok(await page.locator('#result').getByText('No model ran').isVisible(), 'the result says that it is scripted');
  await page.getByRole('button', { name: 'Play' }).click();
  assert.ok((await step(page)) < 10, 'playing after the end starts again');
  assert.deepEqual(bad, []);
  assert.deepEqual(await page.context().cookies(), []);
});

test(`people and houses of the village tell what they do (${ENGINE})`, async () => {
  const { page } = await open();
  await page.getByRole('button', { name: 'Pause' }).click();
  const canvas = page.locator('canvas');
  await canvas.scrollIntoViewIfNeeded();
  const spot = await page.evaluate(() => { const s = (window as any).hiveStage; const b = s.world.buildings.find((v: any) => v.id === 'hall'); return { x: (b.left + 30 - s.view.x) * s.scale, y: (b.top + 20 - s.view.y) * s.scale }; }).catch(() => null);
  const box = (await canvas.boundingBox())!;
  if (spot && Number.isFinite(spot.x)) await page.mouse.click(box.x + spot.x, box.y + spot.y); else await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.2);
  await page.locator('.card').getByText('Objectives arrive here and become plans.').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.card').waitFor({ state: 'hidden' });
});

test(`the village rests while it is out of sight (${ENGINE})`, async () => {
  const { page } = await open();
  await until(async () => (await step(page)) > 1, 'the recording to move');
  await page.locator('footer').scrollIntoViewIfNeeded();
  const frames = () => page.evaluate(() => (window as any).hiveStage.stats.frames as number);
  await until(async () => { const a = await frames(); await page.waitForTimeout(300); return a === await frames(); }, 'the drawing to stop');
  const at = await step(page);
  await page.waitForTimeout(700);
  assert.equal(await step(page), at, 'the recording waits as well');
  await page.locator('.view').scrollIntoViewIfNeeded();
  await until(async () => (await step(page)) > at, 'the recording to go on');
});

test(`the wheel scrolls the page also above the village (${ENGINE})`, async () => {
  const { page } = await open();
  await page.locator('canvas').hover();
  await page.mouse.wheel(0, 300);
  await until(() => page.evaluate(() => scrollY > 100), 'the page to scroll');
});

test(`the website is accessible by day and at night, and fits six widths (${ENGINE})`, async () => {
  const { page } = await open({ reducedMotion: 'reduce' });
  for (const width of [320, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `no sideways scrolling at ${width}`);
  }
  for (const width of [390, 1280]) for (const night of [false, true]) {
    await page.setViewportSize({ width, height: 800 });
    if ((await page.getByRole('button', { name: 'Night' }).getAttribute('aria-pressed')) !== String(night)) await page.getByRole('button', { name: 'Night' }).click();
    const { violations } = await new AxeBuilder({ page }).analyze();
    assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target} ${n.any[0]?.message ?? ''}`).slice(0, 4).join(' | ')}`), [], `${width} ${night ? 'night' : 'day'}`);
  }
});

test(`nothing moves by itself for people who asked for less motion, and everything has a text without scripts (${ENGINE})`, async () => {
  const calm = await open({ reducedMotion: 'reduce' });
  await calm.page.locator('#village').scrollIntoViewIfNeeded();
  await calm.page.waitForTimeout(1500);
  assert.equal(await step(calm.page), 0);
  await calm.page.getByRole('button', { name: 'Play' }).click();
  await until(async () => (await step(calm.page)) > 0, 'the recording after a click');
  const plain = await open({ javaScriptEnabled: false });
  await plain.page.getByRole('img', { name: /A pixel village/ }).waitFor();
  assert.equal(await plain.page.getByRole('button', { name: 'Copy the commands' }).count(), 0, 'no button that would do nothing');
  assert.equal(await plain.page.getByText('git clone').isVisible(), true);
  assert.deepEqual(plain.bad, []);
});

test(`the keyboard reaches everything (${ENGINE})`, { skip: ENGINE === 'webkit' ? 'WebKit on macOS moves to links only when the system setting says so' : false }, async () => {
  const { page } = await open({ reducedMotion: 'reduce' });
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.className), 'skip');
  const seen = new Set<string>();
  for (let i = 0; i < 50; i++) { seen.add(await page.evaluate(() => { const e = document.activeElement as HTMLElement; return e.id || e.getAttribute('aria-label') || e.textContent!.trim(); })); await page.keyboard.press('Tab'); }
  for (const name of ['night', 'play', 'seek', 'Say hello to Bean', 'copy']) assert.ok(seen.has(name), name);
});

test(`a shared link shows a picture and a description (${ENGINE})`, async () => {
  const { page } = await open();
  const meta = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('meta[property], meta[name]')].map((m) => [m.getAttribute('property') ?? m.getAttribute('name'), m.getAttribute('content')])));
  const home = 'https://sparshsunilnaik.github.io/HIVE/';
  assert.deepEqual([meta['og:url'], await page.locator('link[rel=canonical]').getAttribute('href'), meta['twitter:card']], [home, home, 'summary_large_image']);
  assert.ok(meta['og:title'] && meta['og:description'] && meta['og:image:alt']);
  assert.ok(meta['og:image'].startsWith(home));
  const size = await page.evaluate(async (src) => { const i = new Image(); i.src = src; await i.decode(); return [i.naturalWidth, i.naturalHeight].map(String); }, new URL(meta['og:image'].slice(home.length), ADDRESS).href);
  assert.deepEqual(size, [meta['og:image:width'], meta['og:image:height']]);
});

test(`the page names version, license and download, and brings the license texts (${ENGINE})`, async () => {
  const { page } = await open();
  await page.locator('footer').getByText(`HIVE ${VERSION} is free and open source under the`).waitFor();
  const links = await page.evaluate(() => [...document.querySelectorAll('a')].map((a) => a.href));
  const files = `https://github.com/SparshSunilNaik/HIVE/releases/download/v${VERSION}`;
  for (const l of [`${files}/hive-${VERSION}.tar.gz`, `${files}/SHA256SUMS`]) assert.ok(links.includes(l), l);
  for (const [file, words] of [['license.txt', 'Apache License'], ['preact-license.txt', 'MIT License'], ['jersey-license.txt', 'SIL OPEN FONT LICENSE'], ['atkinson-license.txt', 'SIL OPEN FONT LICENSE']] as const) {
    assert.ok(links.includes(new URL(file, ADDRESS).href), file);
    assert.ok((await (await page.request.get(new URL(file, ADDRESS).href)).text()).includes(words), file);
  }
});
