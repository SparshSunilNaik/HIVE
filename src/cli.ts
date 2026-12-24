#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.HIVE_DATA ? resolve(process.env.HIVE_DATA) : join(root, 'data');
const port = Number(process.env.HIVE_PORT ?? 4483);
const lockFile = join(dataDir, 'hive.lock');
const keyFile = join(dataDir, 'access-key');
const logFile = join(dataDir, 'hive.log');
interface Lock { pid: number; port: number; instance: string }

const say = (text: string) => console.log(text);
const fail = (text: string): never => { console.error(text); process.exit(1); };

function accessKey(): string {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString('base64url'), { mode: 0o600, flag: 'wx' });
  return readFileSync(keyFile, 'utf8').trim();
}
const readLock = (): Lock | null => { try { return JSON.parse(readFileSync(lockFile, 'utf8')); } catch { return null; } };

/** The lock counts only when the server on that port confirms it. A process id alone could belong to another program. */
async function running(): Promise<Lock | null> {
  const lock = readLock();
  if (!lock) return null;
  try {
    const health: any = await fetch(`http://127.0.0.1:${lock.port}/api/health`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json());
    return health.name === 'hive' && health.instance === lock.instance ? lock : null;
  } catch { return null; }
}
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const isHive = (pid: number): boolean => alive(pid) && spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).stdout.includes('cli.ts run');
/** A busy HIVE may answer too late. Its data must not be replaced under it, so its process counts too. */
async function mustBeStopped(): Promise<void> {
  const lock = readLock();
  if (await running() || (lock && isHive(lock.pid))) fail('Stop HIVE first: npm stop');
}
const link = (p: number): string => `http://127.0.0.1:${p}/#key=${accessKey()}`;
const openBrowser = (url: string) => {
  const [command, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['explorer.exe', [url]] : ['xdg-open', [url]];
  spawn(command as string, args as string[], { stdio: 'ignore', detached: true }).on('error', () => say(`Open this address: ${url}`)).unref();
};

async function run(watch: boolean): Promise<void> {
  const [{ Db }, { Engine }, { serve }, web] = await Promise.all([import('./server/db.ts'), import('./server/engine.ts'), import('./server/http.ts'), import('../scripts/build-web.ts')]);
  if (await running()) fail('HIVE is running already.');
  if (!process.argv.includes('--no-build')) await (watch ? web.watchWeb() : web.buildWeb());
  const key = accessKey();
  const instance = randomUUID();
  const old = readLock();
  // Two servers on the same data would both run its tasks. A process id alone may belong to another program by now.
  if (old && old.pid !== process.pid && isHive(old.pid)) fail(`An earlier HIVE (process ${old.pid}) is still there but does not answer. End it before you start another one.`);
  const saved = (await import('./server/backup.ts')).backupBeforeUpgrade(dataDir);
  if (saved) say(`This version stores its data in a new form. Your data was saved first as ${saved}`);
  const db = new Db(join(dataDir, 'hive.db'));
  const engine = new Engine(db, { dataDir });
  const http = await serve(engine, { port, key, webDir: join(root, 'web/dist'), dataDir, instance }).catch((e) => fail(e.code === 'EADDRINUSE' ? `Port ${port} is in use by another program. Choose another one: HIVE_PORT=4484 npm start` : String(e.message)));
  writeFileSync(lockFile, JSON.stringify({ pid: process.pid, port: http.port, instance }), { mode: 0o600 });
  say(`HIVE is running at http://127.0.0.1:${http.port}`);
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await http.close();
    await engine.close();
    db.close();
    if (readLock()?.instance === instance) rmSync(lockFile, { force: true });
    process.exit(0);
  };
  process.on('SIGTERM', stop).on('SIGINT', stop);
}

const commands: Record<string, () => Promise<void>> = {
  async start() {
    const now = await running();
    if (now) { say(`HIVE is running already at http://127.0.0.1:${now.port}`); if (!process.argv.includes('--no-open')) openBrowser(link(now.port)); return; }
    accessKey();
    if (existsSync(logFile) && statSync(logFile).size > 5_000_000) renameSync(logFile, `${logFile}.1`);
    const log = openSync(logFile, 'a', 0o600);
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'run'], { cwd: root, detached: true, stdio: ['ignore', log, log], env: process.env });
    closeSync(log);
    let ended = false;
    child.on('exit', () => { ended = true; });
    for (let i = 0; i < 100 && !ended; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const lock = await running();
      if (!lock) continue;
      child.unref();
      say(`HIVE is running at http://127.0.0.1:${lock.port}\nStop it with: npm stop`);
      if (!process.argv.includes('--no-open')) openBrowser(link(lock.port));
      return;
    }
    fail(`HIVE did not start. The last lines of ${logFile}:\n${readFileSync(logFile, 'utf8').trim().split('\n').slice(-6).join('\n')}`);
  },
  async stop() {
    // A busy HIVE may answer too late. It still has to stop.
    const known = readLock();
    const lock = await running() ?? (known && isHive(known.pid) ? known : null);
    if (!lock) return say('HIVE is not running.');
    process.kill(lock.pid, 'SIGTERM');
    for (let i = 0; i < 100; i++) { await new Promise((r) => setTimeout(r, 100)); if (!alive(lock.pid)) return say('HIVE has stopped. Unfinished missions continue at the next start.'); }
    fail(`HIVE (process ${lock.pid}) did not stop within 10 seconds.`);
  },
  async status() {
    const lock = await running();
    if (!lock) return say('HIVE is not running. Start it with: npm start');
    const s: any = await fetch(`http://127.0.0.1:${lock.port}/api/snapshot`, { headers: { authorization: `Bearer ${accessKey()}` } }).then((r) => r.json());
    const active = s.missions.filter((m: any) => ['running', 'paused', 'planning'].includes(m.state));
    say(`HIVE ${s.version} is running at http://127.0.0.1:${lock.port} (process ${lock.pid})\n${s.runtime.agents} agents, ${s.runtime.activeWorkers} of ${s.runtime.maxWorkers} workers busy, ${s.runtime.activeModel} of ${s.runtime.maxModel} model slots in use\n${active.length ? active.map((m: any) => `- ${m.title}: ${m.state}`).join('\n') : 'No mission is active.'}`);
  },
  async open() {
    const lock = await running();
    if (!lock) return fail('HIVE is not running. Start it with: npm start');
    openBrowser(link(lock.port));
  },
  run: () => run(process.argv.includes('--watch-web')),
  async backup() {
    const lock = await running();
    if (lock) {
      const b: any = await fetch(`http://127.0.0.1:${lock.port}/api/backups`, { method: 'POST', headers: { authorization: `Bearer ${accessKey()}` } }).then((r) => r.json());
      return b.error ? fail(b.error.message) : say(`Saved ${b.name}`);
    }
    const [{ Db }, { createBackup }] = await Promise.all([import('./server/db.ts'), import('./server/backup.ts')]);
    const db = new Db(join(dataDir, 'hive.db'));
    say(`Saved ${createBackup(db, dataDir).name}`);
    db.close();
  },
  async restore() {
    const name = process.argv[3];
    const { listBackups, restoreBackup } = await import('./server/backup.ts');
    if (!name) return say(listBackups(dataDir).map((b) => b.name).join('\n') || 'There are no backups yet.');
    await mustBeStopped();
    say(`Restored ${name}. The earlier data is kept as ${restoreBackup(dataDir, name)}`);
  },
  async 'new-key'() {
    await mustBeStopped();
    rmSync(keyFile, { force: true });
    accessKey();
    say('There is a new access key. Open HIVE again with: npm start');
  },
};

const command = commands[process.argv[2] ?? 'help'];
if (!command) say('Usage: npm start | npm stop | npm run status | npm run open\n       node src/cli.ts run | backup | restore [name] | new-key');
else await command().catch((e) => fail(e instanceof Error ? e.message : String(e)));
