import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Browser, BrowserContextOptions, Page } from 'playwright';
import { SHIFT, launch } from './browsers.ts';

const root = resolve(import.meta.dirname, '../..');

export interface Hive { url: string; key: string; dir: string; browser: Browser; api: (method: string, path: string, body?: unknown) => Promise<any>; open: (o?: BrowserContextOptions & { path?: string; welcomed?: boolean }) => Promise<{ page: Page; errors: string[]; foreign: string[] }>; stop: () => Promise<void>; restart: () => Promise<void> }

/** A real server on its own port with its own data, and a real browser. Models are scripted, so no test needs one. */
export async function hive(port: number, settings: object = {}): Promise<Hive> {
  port += SHIFT;
  const dir = mkdtempSync(join(tmpdir(), 'hive-e2e-'));
  const url = `http://127.0.0.1:${port}`;
  let child: ChildProcess;
  let key = '';
  const api = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${url}/api${path}`, { method, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const v: any = await r.json();
    if (!r.ok) throw new Error(`${path}: ${v.error?.message}`);
    return v;
  };
  const begin = async () => {
    let log = '';
    // The web page is built once by the caller, so that several servers can start at the same time.
    child = spawn(process.execPath, [join(root, 'src/cli.ts'), 'run', '--no-build'], { env: { ...process.env, HIVE_DATA: dir, HIVE_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout!.on('data', (d) => { log += d; });
    child.stderr!.on('data', (d) => { log += d; });
    for (let i = 0; i < 100; i++) { if (log.includes('is running at')) break; if (child.exitCode !== null || i === 99) throw new Error(`HIVE did not start: ${log}`); await new Promise((r) => setTimeout(r, 100)); }
    key = readFileSync(join(dir, 'access-key'), 'utf8').trim();
  };
  const end = async () => { const gone = new Promise((r) => child.once('exit', r)); child.kill('SIGTERM'); await gone; };
  await begin();
  // Whether other programs need the memory now must not decide a test. The waiting itself is tested in test/unit.
  await api('PUT', '/settings', { provider: 'fixture', pauseOnPressure: false, ...settings });
  const browser = await launch();
  return {
    url, dir, browser, api, get key() { return key; },
    async open({ path = '#/colony', welcomed = true, ...o } = {}) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 860 }, ...o });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      const errors: string[] = []; const foreign: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('request', (r) => { if (!r.url().startsWith(url) && !/^(data|blob):/.test(r.url())) foreign.push(r.url()); });
      if (welcomed) await page.addInitScript(() => localStorage.setItem('hive.welcomed', '1'));
      await page.goto(`${url}/#key=${key}`);
      await page.waitForSelector('.top');
      if (path !== '#/colony') await page.evaluate((p) => { location.hash = p; }, path);
      return { page, errors, foreign };
    },
    async stop() { await browser.close(); await end(); rmSync(dir, { recursive: true, force: true }); },
    async restart() { await end(); await begin(); },
  };
}

export async function until<T>(f: () => Promise<T | null | undefined | false>, what: string, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error(`Waited too long for: ${what}`); await new Promise((r) => setTimeout(r, 100)); }
}
