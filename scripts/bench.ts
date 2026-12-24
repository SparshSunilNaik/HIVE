// Measures HIVE on this computer in about a minute. One thing at a time, because parallel measurements would disturb each other.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { DEFAULT_SETTINGS, type TaskSpec } from '../src/shared/contracts.ts';
import { guardAvailable } from '../src/harness/guard.ts';
import { HARNESSES } from '../src/harness/registry.ts';
import { runHarness, tryPatch } from '../src/harness/run.ts';
import { Db } from '../src/server/db.ts';
import { Engine } from '../src/server/engine.ts';
import { buildWeb } from './build-web.ts';

const root = resolve(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'hive-bench-'));
const out: [string, string][] = [];
const note = (name: string, value: string) => { out.push([name, value]); console.log(`${name}: ${value}`); };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const quantile = (list: number[], q: number) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * q))] ?? 0;
const ms = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)} ms`;

const sim = (key: string, dependsOn: string[], time: number): TaskSpec => ({ key, title: key, description: key, role: 'analyst', dependsOn, executor: 'simulated', output: 'text', expected: '', checks: [], priority: 5, maxAttempts: 2, timeoutMs: 20_000, sim: { ms: time, output: 'done' } });
const budget = { maxTasks: 2000, maxAgents: 2000, maxMessages: 50_000, maxRetries: 100, maxParallel: 16 };

// ── The scheduler alone ──────────────────────────────────────────────────

async function engineRun(name: string, agents: number, workers: number, tasks: number, time: number): Promise<void> {
  const db = new Db(join(dir, `${name}.db`));
  const engine = new Engine(db, {});
  engine.saveSettings({ ...engine.settings, pauseOnPressure: false, colonySize: agents, maxWorkers: workers });
  const from = db.lastSeq();
  const begin = performance.now();
  const m = engine.launch({ title: name, objective: name, mode: 'simulation', strategy: 'map_reduce', budget, tasks: Array.from({ length: tasks }, (_, i) => sim(`t${i}`, [], time)) });
  await engine.finished(m.id);
  const took = performance.now() - begin;
  const events = db.lastSeq() - from;
  const gaps = db.all('SELECT (finished_at - started_at) AS ms FROM attempts').map((r) => r.ms as number);
  if (time === 0) note(`Scheduler, ${agents} agents, ${tasks} empty tasks, ${workers} workers`, `${Math.round((tasks / took) * 1000).toLocaleString('en-US')} tasks and ${Math.round((events / took) * 1000).toLocaleString('en-US')} journal entries a second`);
  else if (name === 'timed') {
    note(`Overhead per ${time} ms task, ${workers} workers`, `${ms(quantile(gaps, 0.5) - time)} median, ${ms(quantile(gaps, 0.95) - time)} at the 95th percentile`);
    note(`Use of the workers`, `${Math.round(((tasks * time) / workers / took) * 100)}% of the possible maximum`);
  }
  if (name === 'growth') {
    const size = () => { db.all('PRAGMA wal_checkpoint(TRUNCATE)'); return statSync(join(dir, `${name}.db`)).size; };
    note(`Database, for each finished task`, `${(size() / tasks / 1024).toFixed(1)} KB, with ${(events / tasks).toFixed(1)} journal entries`);
    const start = performance.now();
    engine.remove(m.id);
    note(`Deleting a mission with ${tasks} tasks`, ms(performance.now() - start));
  }
  await engine.close();
  db.close();
}

// ── Coding tools ─────────────────────────────────────────────────────────

/** A stand-in tool answers at once, so what remains is the work of HIVE: copy, sandbox, process, comparison. */
async function tools(files: number): Promise<void> {
  const project = join(realpathSync(dir), `project-${files}`);
  for (let i = 0; i < files; i++) { if (i % 50 === 0) mkdirSync(join(project, `d${i / 50}`), { recursive: true }); writeFileSync(join(project, `d${Math.floor(i / 50)}/f${i}.js`), `export const n${i} = ${i};\n`.repeat(40)); }
  writeFileSync(join(project, 'sum.js'), 'export const add = (a, b) => a - b;\n');
  spawnSync('git', ['init', '-q', project]);
  const before: number[] = []; const all: number[] = []; const trial: number[] = [];
  for (let i = 0; i < 6; i++) {
    const begin = performance.now();
    const r = await runHarness({ harness: HARNESSES.claude, settings: { ...DEFAULT_SETTINGS.harnesses.claude, enabled: true, source: 'account', model: 'fix', path: join(root, 'test/support/fake-tool/claude') }, access: 'write', prompt: 'Fix it.', schema: null, workspace: project, patches: [], local: null, signal: AbortSignal.timeout(60_000) });
    const took = performance.now() - begin;
    const start = performance.now();
    await tryPatch({ workspace: project, patch: r.patch!.text, command: ['node', '--version'], signal: AbortSignal.timeout(60_000) });
    if (i) { before.push(r.startedMs); all.push(took); trial.push(performance.now() - start); }
  }
  note(`Coding tool, project of ${files.toLocaleString('en-US')} files`, `${ms(quantile(before, 0.5))} until the tool starts, ${ms(quantile(all, 0.5))} for a whole run with a stand-in that needs almost no time`);
  note(`Testing a change, project of ${files.toLocaleString('en-US')} files`, `${ms(quantile(trial, 0.5))} for a fresh copy, the patch and an almost empty command`);
}

// ── A real server and a real page ────────────────────────────────────────

const port = 4519;
const url = `http://127.0.0.1:${port}`;
const data = join(dir, 'server');
let child: ChildProcess;
const key = () => readFileSync(join(data, 'access-key'), 'utf8').trim();
const api = async (method: string, path: string, body?: unknown): Promise<any> => (await fetch(`${url}/api${path}`, { method, headers: { authorization: `Bearer ${key()}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json();
async function start(): Promise<number> {
  const begin = performance.now();
  child = spawn(process.execPath, [join(root, 'src/cli.ts'), 'run', '--no-build'], { env: { ...process.env, HIVE_DATA: data, HIVE_PORT: String(port) }, stdio: 'ignore' });
  for (;;) { try { await fetch(`${url}/api/health`); return performance.now() - begin; } catch { if (child.exitCode !== null) throw new Error('HIVE did not start.'); await wait(10); } }
}
const stop = async (signal: NodeJS.Signals) => { const gone = new Promise((r) => child.once('exit', r)); child.kill(signal); await gone; };
const usage = () => { const [time, rss] = spawnSync('ps', ['-p', String(child.pid), '-o', 'time=,rss='], { encoding: 'utf8' }).stdout.trim().split(/\s+/); const [m, s] = time!.split(':'); return { cpu: Number(m) * 60 + Number(s), rss: Number(rss) / 1024 }; };

async function server(): Promise<void> {
  note('Start until the first answer', ms(await start()));
  await api('PUT', '/settings', { provider: 'fixture', pauseOnPressure: false });
  await wait(1000);
  const a = usage();
  await wait(8000);
  const b = usage();
  note('Server at rest, 48 agents', `${((b.cpu - a.cpu) / 8 * 100).toFixed(1)}% of one processor core, ${Math.round(b.rss)} MB`);

  const demo = await api('POST', '/missions', { template: 'demo-rush', objective: 'Sort 96 parcels onto the right shelves and write a catalogue.' });
  await api('POST', `/missions/${demo.id}/start`, { planHash: demo.planHash, scopes: [] });
  await wait(4000);
  await stop('SIGKILL');
  const begin = performance.now();
  await start();
  for (;;) { const s = await api('GET', '/snapshot'); if (s.runtime.activeWorkers > 0) break; await wait(20); }
  note('From a killed process to running tasks again', ms(performance.now() - begin));
  await api('POST', `/missions/${demo.id}/cancel`);
}

async function page(): Promise<void> {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  for (const size of [48, 1000, 2000]) {
    await api('PUT', '/settings', { colonySize: size });
    const p = await browser.newPage({ viewport: { width: 1470, height: 830 }, deviceScaleFactor: 2 });
    await p.addInitScript(() => (globalThis as any).localStorage.setItem('hive.welcomed', '1'));
    const begin = performance.now();
    await p.goto(`${url}/#key=${key()}`);
    await p.waitForFunction((n) => (globalThis as any).hiveStage?.inspect().agents === n, size);
    const ready = performance.now() - begin;
    const m = await api('POST', '/missions', { template: 'demo-rush', objective: 'Sort 96 parcels onto the right shelves and write a catalogue.' });
    await api('POST', `/missions/${m.id}/start`, { planHash: m.planHash, scopes: [] });
    await wait(2500);
    await p.evaluate(() => { (globalThis as any).hiveStage.stats = { frames: 0, ms: 0, worst: 0 }; });
    await wait(4000);
    const s: any = await p.evaluate(() => (globalThis as any).hiveStage.stats);
    note(`Colony with ${size} agents during a rush`, `${Math.round(s.frames / 4)} frames a second, ${ms(s.ms / s.frames)} to draw one, ${ms(s.worst)} for the slowest, page ready after ${ms(ready)}`);
    await api('POST', `/missions/${m.id}/cancel`);
    await p.close();
  }
  await browser.close();
}

try {
  const chip = process.platform === 'darwin' ? spawnSync('sysctl', ['-n', 'machdep.cpu.brand_string'], { encoding: 'utf8' }).stdout.trim() : cpus()[0]!.model;
  note('Computer', `${chip}, ${cpus().length} cores, ${Math.round(totalmem() / 2 ** 30)} GB, Node ${process.versions.node}`);
  for (const agents of [10, 48, 100, 500, 1000, 2000]) await engineRun(`empty${agents}`, agents, agents <= 48 ? 6 : 16, 1500, 0);
  await engineRun('growth', 48, 6, 1000, 1);
  await engineRun('timed', 48, 6, 300, 50);
  if (guardAvailable()) { await tools(20); await tools(2000); }
  await buildWeb();
  await server();
  await page();
  await stop('SIGTERM');
  if (process.argv.includes('--save')) writeFileSync(join(root, 'docs/performance.md'), `# Performance\n\nMeasured by \`npm run bench -- --save\` on ${new Date().toISOString().slice(0, 10)}. The browser was a headless Chromium at 1470 by 830 points with two pixels per point.\n\n| Measurement | Result |\n| --- | --- |\n${out.map(([a, b]) => `| ${a} | ${b} |`).join('\n')}\n\nThe server figures come from scripted tasks, so they show the cost of HIVE itself. The speed of a language model is a matter of your model and your computer. Figures vary by some percent from run to run.\n\n"Agents" are names and roles in the database. The number of workers decides how many tasks run at once, and that number, not the number of agents, decides the speed.\n\n## Before\n\nVersion 0.9.0-rc.1 reached 3,851 tasks a second with 48 agents on the same computer, started in 110 ms and needed 112 MB. These older figures are here for comparison only.\n`);
} finally {
  if (child! && child.exitCode === null) child.kill('SIGKILL');
  rmSync(dir, { recursive: true, force: true });
}
