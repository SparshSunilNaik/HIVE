import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const dataDir = process.env.HIVE_DATA ? resolve(process.env.HIVE_DATA) : join(root, 'data');
export const lockFile = join(dataDir, 'hive.lock');
/** `access-key` opens everything. `client-key` is for other programs and can only ask. */
export const keyFile = (kind: 'access-key' | 'client-key'): string => join(dataDir, kind);

export interface Lock { pid: number; port: number; instance: string }
export class Failure extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

export function readKey(kind: 'access-key' | 'client-key', create = false): string {
  const file = keyFile(kind);
  if (create && !existsSync(file)) { mkdirSync(dataDir, { recursive: true, mode: 0o700 }); writeFileSync(file, randomBytes(32).toString('base64url'), { mode: 0o600, flag: 'wx' }); }
  return readFileSync(file, 'utf8').trim();
}
export const readLock = (): Lock | null => { try { return JSON.parse(readFileSync(lockFile, 'utf8')); } catch { return null; } };

/** The lock counts only when the server on that port confirms it. A process id alone could belong to another program. */
export async function running(): Promise<Lock | null> {
  const lock = readLock();
  if (!lock) return null;
  try {
    const health: any = await fetch(`http://127.0.0.1:${lock.port}/api/health`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json());
    return health.name === 'hive' && health.instance === lock.instance ? lock : null;
  } catch { return null; }
}

/** The programs above this one. If one of them belongs to a mission, HIVE knows that the mission is asking. */
export function ancestors(): number[] {
  const parents = new Map(spawnSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8', timeout: 3000 }).stdout?.trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number) as [number, number]) ?? []);
  const out: number[] = [];
  for (let pid = process.pid; pid > 1 && out.length < 40; pid = parents.get(pid) ?? 0) out.push(pid);
  return out;
}

export interface Caller { key: 'access-key' | 'client-key'; via: 'cli' | 'mcp'; name: string }

/** Calls version 1 of the API. */
export async function call<T = any>(who: Caller, method: 'GET' | 'POST', path: string, body?: unknown, signal: AbortSignal = AbortSignal.timeout(60_000)): Promise<T> {
  const lock = await running();
  if (!lock) throw new Failure('not_running', 'HIVE is not running. Its owner can start it with "npm start" in the HIVE folder.');
  let key: string;
  try { key = readKey(who.key); } catch { throw new Failure('unauthorized', `HIVE's ${who.key} cannot be read from here.`); }
  const response = await fetch(`http://127.0.0.1:${lock.port}/api/v1${path}`, {
    method, signal, redirect: 'error', ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'x-hive-via': who.via, 'x-hive-client': encodeURI(who.name).slice(0, 60), 'x-hive-lineage': process.env.HIVE_LINEAGE ?? '', 'x-hive-processes': ancestors().join(',') },
  }).catch((e) => { throw new Failure('not_running', signal.aborted ? 'HIVE did not answer in time.' : `HIVE did not answer: ${(e as Error).message}`); });
  const value: any = await response.json().catch(() => { throw new Failure('internal', 'HIVE sent an answer that cannot be read.'); });
  if (!response.ok) throw new Failure(value.error?.code ?? 'internal', value.error?.message ?? `HIVE answered ${response.status}.`);
  return value;
}
