#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { Failure, call, dataDir, keyFile, lockFile, readKey, readLock, root, running, type Caller } from './local.ts';

/** 0 is success. Scripts can tell the other cases apart. */
const EXIT = { failed: 1, usage: 2, not_running: 3, waiting: 4, mission: 5 } as const;
const port = Number(process.env.HIVE_PORT ?? 4483);
const logFile = join(dataDir, 'hive.log');

const say = (text: string) => console.log(text);
const fail = (text: string, code: number = EXIT.failed): never => { console.error(text); process.exit(code); };
const accessKey = () => readKey('access-key', true);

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
  const [{ Db }, { Engine }, { serve }, web, { backupBeforeUpgrade }] = await Promise.all([import('./server/db.ts'), import('./server/engine.ts'), import('./server/http.ts'), import('../scripts/build-web.ts'), import('./server/backup.ts')]);
  if (await running()) fail('HIVE is running already.');
  if (!process.argv.includes('--no-build')) await (watch ? web.watchWeb() : web.buildWeb());
  const key = accessKey();
  const instance = randomUUID();
  const old = readLock();
  // Two servers on the same data would both run its tasks. A process id alone may belong to another program by now.
  if (old && old.pid !== process.pid && isHive(old.pid)) fail(`An earlier HIVE (process ${old.pid}) is still there but does not answer. End it before you start another one.`);
  const saved = backupBeforeUpgrade(dataDir);
  if (saved) say(`This version stores its data in a new form. Your data was saved first as ${saved}`);
  const db = new Db(join(dataDir, 'hive.db'));
  const engine = new Engine(db, { dataDir });
  const http = await serve(engine, { port, key, clientKey: readKey('client-key', true), webDir: join(root, 'web/dist'), dataDir, instance }).catch((e) => fail(e.code === 'EADDRINUSE' ? `Port ${port} is in use by another program. Choose another one: HIVE_PORT=4484 npm start` : String(e.message)));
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

// ── Talking to a running HIVE ────────────────────────────────────────────

/** A person at a terminal is the owner. Anything else, such as a script or a coding tool, may only ask. */
const person = process.stdin.isTTY === true && !process.env.HIVE_LINEAGE;
const me: Caller = { key: person ? 'access-key' : 'client-key', via: 'cli', name: process.env.HIVE_CLIENT ?? 'the command line' };

function options<T extends NonNullable<ParseArgsConfig['options']>>(args: string[], config: T, allowed: [number, number]) {
  try {
    const { values, positionals } = parseArgs({ args, options: { ...config, json: { type: 'boolean' } }, allowPositionals: true });
    if (positionals.length < allowed[0] || positionals.length > allowed[1]) throw new Error('The number of arguments is wrong.');
    return { values: values as Record<string, any>, positionals };
  } catch (e) { return fail(`${(e as Error).message}\n\n${HELP}`, EXIT.usage); }
}
const show = (json: boolean | undefined, value: unknown, text: () => string) => say(json ? JSON.stringify(value, null, 2) : text());
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

const REQUEST = {
  title: { type: 'string' }, template: { type: 'string', short: 't' }, strategy: { type: 'string', short: 's' }, input: { type: 'string', short: 'i', multiple: true }, folder: { type: 'string', short: 'f' }, tool: { type: 'string', multiple: true },
  review: { type: 'string' }, test: { type: 'string' }, rule: { type: 'string', multiple: true }, accept: { type: 'string', multiple: true }, runs: { type: 'string' },
} as const;
function request(v: Record<string, any>, objective: string): object {
  const inputs = (v.input ?? []).map((path: string) => {
    if (!existsSync(path) || !statSync(path).isFile()) return fail(`There is no file named "${path}".`, EXIT.usage);
    if (statSync(path).size > 2_000_000) return fail(`"${path}" is larger than 2 MB.`, EXIT.usage);
    return { name: basename(path), mediaType: /\.csv$/i.test(path) ? 'text/csv' : /\.json$/i.test(path) ? 'application/json' : 'text/plain', text: readFileSync(path, 'utf8') };
  });
  return {
    objective, ...(v.title ? { title: v.title } : {}), ...(v.template ? { template: v.template } : {}), ...(v.strategy ? { strategy: v.strategy } : {}), ...(inputs.length ? { inputs } : {}), ...(v.folder ? { workspace: resolve(v.folder) } : {}),
    ...(v.tool ? { crew: v.tool } : {}), ...(v.review && v.review !== 'none' ? { reviewer: v.review } : {}), ...(v.test ? { testCommand: v.test } : {}), ...(v.rule ? { constraints: v.rule } : {}), ...(v.accept ? { acceptance: v.accept } : {}), ...(v.runs ? { budget: { maxHarnessRuns: Number(v.runs) } } : {}),
  };
}
const planText = (tasks: any[] | null): string => (tasks ? tasks.map((t) => `  ${t.key.padEnd(14)} ${t.title} (${t.done_by}${t.files ? `, files: ${t.files === 'write' ? 'may change a copy' : 'may read a copy'}` : ''})${t.needs.length ? `, after ${t.needs.join(', ')}` : ''}${t.command ? `\n${' '.repeat(17)}runs: ${t.command.join(' ')}` : ''}`).join('\n') : '  A model will draft the plan.');
const missionText = (m: any): string => [
  `${m.title}\n${m.id}: ${m.state}${m.outcome ? `, ${m.outcome}` : ''}`, m.outcome_means ?? '', `Tasks: ${Object.entries(m.tasks).map(([k, n]) => `${n} ${k.replace('_', ' ')}`).join(', ') || 'none yet'}`,
  `Used: ${plural(m.usage.model_calls, 'model call')}, ${plural(m.usage.tool_runs, 'run')} of coding tools, ${m.usage.active_seconds} s`, m.next,
].filter(Boolean).join('\n');
const endCode = (m: any): number => (m.state === 'completed' ? 0 : m.waiting_for_owner ? EXIT.waiting : ['failed', 'cancelled', 'paused'].includes(m.state) ? EXIT.mission : 0);
async function settle(id: string): Promise<any> {
  for (;;) {
    const m = await call(me, 'GET', `/missions/${id}?wait=45`);
    if (['completed', 'failed', 'cancelled', 'paused'].includes(m.state) || (m.state === 'planned' && !m.waiting_for_owner)) return m;
  }
}
const checkId = (id: string | undefined): string => (/^msn_[a-f0-9]{16}$/.test(id ?? '') ? id! : fail('Give the id of a mission, such as msn_0123456789abcdef. "hive mission list" shows them.', EXIT.usage));

const mission: Record<string, (args: string[]) => Promise<void>> = {
  async preview(args) {
    const { values: v, positionals } = options(args, REQUEST, [1, 1]);
    const p = await call(me, 'POST', '/preview', request(v, positionals[0]!));
    show(v.json, p, () => `${p.title}\n${p.note}\n\n${planText(p.tasks)}\n\nPermissions: ${p.permissions.join(', ') || 'none'}`);
  },
  async create(args) {
    const { values: v, positionals } = options(args, REQUEST, [1, 1]);
    const m = await call(me, 'POST', '/missions', request(v, positionals[0]!));
    show(v.json, m, () => `${missionText(m)}\n\nStart it with: hive mission start ${m.id}`);
  },
  async list(args) {
    const { values: v } = options(args, {}, [0, 0]);
    const r = await call(me, 'GET', '/missions');
    show(v.json, r, () => r.missions.map((m: any) => `${m.id}  ${m.state.padEnd(10)} ${m.title}`).join('\n') || 'There are no missions.');
  },
  async start(args) {
    const { values: v, positionals } = options(args, { wait: { type: 'boolean', short: 'w' } }, [1, 1]);
    const id = checkId(positionals[0]);
    let m = await call(me, 'GET', `/missions/${id}?wait=45`);
    if (person) {
      const { tasks } = await call(me, 'GET', `/missions/${id}/tasks`);
      if (m.state !== 'planned') fail(`This mission is ${m.state}. Only a planned mission can start.`);
      console.error(`${m.title}\n${m.objective}\n\n${planText(tasks)}\n\nPermissions: ${m.permissions.join(', ') || 'none'}\n`);
      const ask = createInterface({ input: process.stdin, output: process.stderr });
      const yes = /^y(es)?$/i.test((await ask.question('Start this mission with these permissions? [y/N] ')).trim());
      ask.close();
      if (!yes) return say('Nothing was started.');
      m = await call(me, 'POST', `/missions/${id}/start`, { plan_hash: m.plan_hash, permissions: m.permissions });
    } else m = await call(me, 'POST', `/missions/${id}/start`, { plan_hash: m.plan_hash });
    if (v.wait) m = await settle(id);
    show(v.json, m, () => missionText(m));
    process.exitCode = endCode(m);
  },
  async status(args) {
    const { values: v, positionals } = options(args, { wait: { type: 'boolean', short: 'w' } }, [1, 1]);
    const id = checkId(positionals[0]);
    const m = v.wait ? await settle(id) : await call(me, 'GET', `/missions/${id}`);
    const { tasks } = await call(me, 'GET', `/missions/${id}/tasks`);
    show(v.json, { ...m, task_list: tasks }, () => `${missionText(m)}\n\n${tasks.map((t: any) => `  ${t.state.padEnd(18)} ${t.title}${t.agent ? ` (${t.agent})` : ''}${t.error ? `\n${' '.repeat(21)}${t.error}` : ''}`).join('\n')}`);
    if (v.wait) process.exitCode = endCode(m);
  },
  async export(args) {
    const { values: v, positionals } = options(args, { format: { type: 'string' }, out: { type: 'string', short: 'o' } }, [1, 1]);
    const e = await call(me, 'GET', `/missions/${checkId(positionals[0])}/export?format=${encodeURIComponent(v.format ?? 'md')}`);
    if (!v.out) return void process.stdout.write(e.text);
    try { writeFileSync(v.out, e.text, { flag: 'wx' }); } catch (error) { fail((error as NodeJS.ErrnoException).code === 'EEXIST' ? `"${v.out}" exists already. HIVE does not overwrite it.` : (error as Error).message); }
    say(`Saved as ${v.out}`);
  },
};
for (const what of ['pause', 'resume', 'cancel'] as const) {
  mission[what] = async (args) => {
    const { values: v, positionals } = options(args, {}, [1, 1]);
    const m = await call(me, 'POST', `/missions/${checkId(positionals[0])}/${what}`, {});
    show(v.json, m, () => missionText(m));
  };
}

const executors: Record<string, (args: string[]) => Promise<void>> = {
  async list(args) {
    const { values: v } = options(args, {}, [0, 0]);
    const r = await call(me, 'GET', '/executors');
    show(v.json, r, () => r.executors.map((e: any) => `${e.id.padEnd(10)} ${(e.ready ? 'ready' : 'not ready').padEnd(10)} ${e.label}${e.version ? ` ${e.version}` : ''}${e.note ? `. ${e.note}` : ''}`).join('\n'));
  },
  async inspect(args) {
    const { values: v, positionals } = options(args, {}, [1, 1]);
    const e = (await call(me, 'GET', '/executors?refresh=1')).executors.find((x: any) => x.id === positionals[0]) ?? fail(`HIVE does not know "${positionals[0]}". "hive executors list" shows all.`, EXIT.usage);
    show(v.json, e, () => [`${e.label}${e.version ? ` ${e.version}` : ''}: ${e.ready ? 'ready' : 'not ready'}`, e.note, ...(e.can ? [`Works with: ${e.uses}`, `Abilities: ${Object.entries(e.can).filter(([, yes]) => yes).map(([k]) => k).join(', ')}`, `License: ${e.license}`, e.homepage, ...e.limits.map((l: string) => `- ${l}`)] : [])].filter(Boolean).join('\n'));
  },
};
const sub = (table: Record<string, (args: string[]) => Promise<void>>, name: string) => async (args: string[]): Promise<void> => { const f = Object.hasOwn(table, args[0] ?? '') ? table[args[0]!] : undefined; if (!f) fail(`Say what to do: hive ${name} ${Object.keys(table).join(' | ')}`, EXIT.usage); await f!(args.slice(1)); };

const commands: Record<string, (args: string[]) => Promise<void>> = {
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
    for (let i = 0; i < 120; i++) { await new Promise((r) => setTimeout(r, 100)); if (!alive(lock.pid)) return say('HIVE has stopped. Unfinished missions continue at the next start.'); }
    fail(`HIVE (process ${lock.pid}) did not stop within 12 seconds.`);
  },
  async status(args) {
    const { values: v } = options(args, {}, [0, 0]);
    const lock = await running();
    if (!lock) { if (v.json) say(JSON.stringify({ running: false })); else say('HIVE is not running. Start it with: npm start'); process.exitCode = EXIT.not_running; return; }
    const s = await call(me, 'GET', '/status');
    show(v.json, { running: true, address: `http://127.0.0.1:${lock.port}`, ...s }, () => [
      `HIVE ${s.version} is running at http://127.0.0.1:${lock.port} (process ${lock.pid})`, s.stopped_by_owner ? 'The emergency stop is on.' : s.waiting_because ?? '',
      `${s.agents} agents, ${s.workers.busy} of ${s.workers.limit} workers busy, ${s.model_slots.busy} of ${s.model_slots.limit} model slots and ${s.coding_tools.busy} of ${s.coding_tools.limit} places for coding tools in use`,
      `Missions${person ? '' : ' of programs'}: ${Object.entries(s.missions).map(([k, n]) => `${n} ${k}`).join(', ') || 'none'}`,
    ].filter(Boolean).join('\n'));
  },
  async doctor(args) {
    const { values: v } = options(args, {}, [0, 0]);
    const { examine } = await import('./doctor.ts');
    const found = await examine();
    show(v.json, { findings: found }, () => found.map((f) => `${{ ok: 'ok     ', note: 'note   ', problem: 'PROBLEM' }[f.state]}  ${f.check.padEnd(13)} ${f.detail}`).join('\n'));
    if (found.some((f) => f.state === 'problem')) process.exitCode = EXIT.failed;
  },
  executors: sub(executors, 'executors'),
  mission: sub(mission, 'mission'),
  async mcp(args) {
    if (args[0] === 'config') { const { clientGuide } = await import('./clients.ts'); return say(clientGuide(args[1]) ?? fail('Choose a client: claude, codex, pi, opencode or other', EXIT.usage)); }
    if (args.length) fail('Usage: hive mcp | hive mcp config claude|codex|pi|opencode|other', EXIT.usage);
    await (await import('./mcp.ts')).serveMcp();
  },
  async open() {
    const lock = await running();
    if (!lock) return fail('HIVE is not running. Start it with: npm start', EXIT.not_running);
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
  async restore(args) {
    const name = args[0];
    const { listBackups, restoreBackup } = await import('./server/backup.ts');
    if (!name) return say(listBackups(dataDir).map((b) => b.name).join('\n') || 'There are no backups yet.');
    await mustBeStopped();
    say(`Restored ${name}. The earlier data is kept as ${restoreBackup(dataDir, name)}`);
  },
  async 'new-key'() {
    await mustBeStopped();
    for (const kind of ['access-key', 'client-key'] as const) { rmSync(keyFile(kind), { force: true }); readKey(kind, true); }
    say('There are new keys for you and for other programs. Open HIVE again with: npm start');
  },
};

const HELP = `Usage: hive <command> [options]        ("node src/cli.ts" works in place of "hive")

  start [--no-open]   stop   open   status   doctor
  executors list | inspect <id>
  mission preview "<objective>" [options]     shows the plan and stores nothing
  mission create  "<objective>" [options]
  mission start <id> [--wait]                 you confirm the plan first
  mission status <id> [--wait]   list   pause <id>   resume <id>   cancel <id>
  mission export <id> [--format md|json|patch] [--out <file>]
  mcp                                         serves other programs on standard input and output
  mcp config claude|codex|pi|opencode|other   prints how to connect one. Changes nothing.
  backup   restore [name]   new-key

Options for a mission
  -t, --template <id>   -s, --strategy <id>   -i, --input <file>   --title <text>
  -f, --folder <path>   --tool claude|codex|pi|opencode   --test "npm test"   --review <tool>|model|none
  --rule <text>   --accept <text>   --runs <number>

--json prints JSON. A script or another program can create missions, but you start them: from a terminal or in HIVE.
Exit codes: 0 done, 1 failed, 2 wrong use, 3 HIVE is not running, 4 waiting for your approval, 5 the mission did not complete.`;

const [name = 'help', ...rest] = process.argv.slice(2);
if (['help', '--help', '-h'].includes(name)) say(HELP);
else if (name === '--version') say((JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version);
else if (!Object.hasOwn(commands, name)) fail(`HIVE does not know "${name}".\n\n${HELP}`, EXIT.usage);
else await commands[name]!(rest).catch((e) => fail(e instanceof Error ? e.message : String(e), e instanceof Failure && e.code === 'not_running' ? EXIT.not_running : EXIT.failed));
