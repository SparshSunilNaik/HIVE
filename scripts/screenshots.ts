// Takes the pictures in docs/images from a throwaway colony. Needs no model.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { ROLE_IDS } from '../src/shared/roles.ts';
import { CELL_H, CELL_W, drawPerson, lookOf, type Frame } from '../web/colony/people.ts';
import { Px } from '../web/colony/px.ts';
import { toPng } from './png.ts';
import { buildWeb } from './build-web.ts';

const root = resolve(import.meta.dirname, '..');
const images = join(root, 'docs/images');
mkdirSync(images, { recursive: true });

const FRAMES: Frame[] = ['down', 'side1', 'up2', 'type1', 'read1', 'look1', 'sit', 'cheer2', 'worry'];
const sheet = new Px(FRAMES.length * (CELL_W + 4) + 4, ROLE_IDS.length * (CELL_H + 3) + 4).rect(0, 0, 999, 999, '#8cc267');
ROLE_IDS.forEach((role, y) => FRAMES.forEach((f, x) => sheet.blit(drawPerson(lookOf(y * 131 + x * 7 + 5, role, null), f), 4 + x * (CELL_W + 4), 3 + y * (CELL_H + 3))));
writeFileSync(join(images, 'characters.png'), toPng(sheet, 3));

await buildWeb();
const browser = await chromium.launch();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function colony(port: number, work: (h: { api: (m: string, p: string, b?: unknown) => Promise<any>; run: (t: string, extra?: object) => Promise<any>; page: (o?: { w?: number; h?: number; welcomed?: boolean }) => Promise<{ go: (hash: string, ms?: number) => Promise<void>; shot: (name: string) => Promise<void>; p: any }> }) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'hive-shots-'));
  const child = spawn(process.execPath, [join(root, 'src/cli.ts'), 'run', '--no-build'], { env: { ...process.env, HIVE_DATA: dir, HIVE_PORT: String(port) }, stdio: 'ignore' });
  try {
    const url = `http://127.0.0.1:${port}`;
    for (let i = 0; ; i++) { try { await fetch(`${url}/api/health`); break; } catch { if (i > 100) throw new Error('HIVE did not start.'); await wait(100); } }
    const key = readFileSync(join(dir, 'access-key'), 'utf8').trim();
    const api = async (method: string, path: string, body?: unknown): Promise<any> => { const r = await fetch(`${url}/api${path}`, { method, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); const v: any = await r.json(); if (!r.ok) throw new Error(v.error?.message); return v; };
    await api('PUT', '/settings', { provider: 'fixture', pauseOnPressure: false, appearance: { time: 'day' } });
    const templates = await api('GET', '/templates');
    await work({
      api,
      run: async (template, extra = {}) => { const t = templates.find((v: any) => v.id === template); const m = await api('POST', '/missions', { template, objective: t.objective, ...(t.sampleInputs.length ? { inputs: t.sampleInputs } : {}), ...extra }); return api('POST', `/missions/${m.id}/start`, { planHash: m.planHash, scopes: m.requiredScopes }); },
      page: async (o = {}) => {
        const c = await browser.newContext({ viewport: { width: o.w ?? 1470, height: o.h ?? 830 }, deviceScaleFactor: 2 });
        const p = await c.newPage();
        if (o.welcomed !== false) await p.addInitScript(() => (globalThis as any).localStorage.setItem('hive.welcomed', '1'));
        await p.goto(`${url}/#key=${key}`);
        await p.waitForSelector('.top');
        await wait(900);
        return { p, go: async (hash, ms = 600) => { await p.evaluate((h) => { (globalThis as any).location.hash = h; }, hash); await wait(ms); }, shot: async (name) => { await p.screenshot({ path: join(images, `${name}.jpg`), type: 'jpeg', quality: 86, scale: name.startsWith('detail') ? 'device' : 'css' }); console.log(name); } };
      },
    });
  } finally { child.kill('SIGTERM'); rmSync(dir, { recursive: true, force: true }); }
}

await Promise.all([
  colony(4521, async ({ api, run, page }) => {
    const first = await page({ welcomed: false });
    await first.shot('01-first-run');
    const a = await page();
    await a.shot('02-idle-colony');
    const m = await run('demo-festival');
    await wait(10_500);
    await a.shot('03-active-mission');
    const busy = (await api('GET', `/missions/${m.id}`)).tasks.find((t: any) => t.state === 'running');
    await a.go(`#/colony/agent/${busy.agentId}`); await a.shot('04-agent-inspector');
    await a.go('#/colony/place/laboratory'); await a.shot('05-department-inspector');
    await a.go('#/colony');
    for (;;) { if ((await api('GET', `/missions/${m.id}`)).mission.state === 'completed') break; await wait(100); }
    await wait(700); await a.shot('07-completed-mission');
    await a.go(`#/missions/${m.id}`); await a.shot('08-result');
    await a.go(`#/missions/${m.id}/plan`); await a.shot('09-plan');
    await a.go(`#/journal/${m.id}`, 9500); await a.shot('10-replay');
    await api('PUT', '/settings', { appearance: { time: 'night' } });
    await a.go('#/colony', 1200); await a.shot('12-night');
    const phone = await page({ w: 390, h: 844 }); await phone.shot('14-phone');
  }),
  colony(4522, async ({ api, run, page }) => {
    const a = await page();
    await a.go('#/new'); await a.shot('06-mission-creation');
    await a.go('#/new/documents'); await a.shot('06b-mission-form');
    await a.p.getByRole('button', { name: 'Make a plan' }).click(); await wait(900); await a.shot('06c-review');
    await a.go('#/agents'); await a.shot('15-agents');
    await api('POST', '/lab', { suite: 'packing' });
    await a.go('#/laboratory', 3000); await a.p.locator('.report').evaluate((e: any) => e.scrollIntoView()); await a.p.evaluate(() => (globalThis as any).scrollBy(0, -80)); await a.shot('11-laboratory');
    await a.go('#/journal'); await a.shot('16-journal');
    await a.go('#/settings'); await a.shot('17-settings');
    await api('PUT', '/settings', { colonySize: 1000 });
    await a.go('#/colony', 1200);
    await run('demo-rush'); await wait(7000); await a.shot('13-large-colony');
  }),
]);
await browser.close();
