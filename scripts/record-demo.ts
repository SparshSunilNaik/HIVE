// Records the lantern festival for the website: one real run of the scripted mission in a throwaway colony.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Agent, HiveEvent } from '../src/shared/contracts.ts';

const root = resolve(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'hive-record-'));
const url = 'http://127.0.0.1:4523';
const child = spawn(process.execPath, [join(root, 'src/cli.ts'), 'run', '--no-build'], { env: { ...process.env, HIVE_DATA: dir, HIVE_PORT: '4523' }, stdio: 'ignore' });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
try {
  for (let i = 0; ; i++) { try { await fetch(`${url}/api/health`); break; } catch { if (i > 100) throw new Error('HIVE did not start.'); await wait(100); } }
  const key = readFileSync(join(dir, 'access-key'), 'utf8').trim();
  const api = async (method: string, path: string, body?: unknown): Promise<any> => { const r = await fetch(`${url}/api${path}`, { method, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); const v: any = await r.json(); if (!r.ok) throw new Error(v.error?.message); return v; };
  await api('PUT', '/settings', { provider: 'fixture', pauseOnPressure: false });
  // The five who introduce themselves on the page. Renaming is an ordinary function of HIVE.
  const agents: Agent[] = (await api('GET', '/snapshot')).agents;
  for (const [role, name] of [['coordinator', 'Pip'], ['researcher', 'Mochi'], ['courier', 'Bean'], ['verifier', 'Clover'], ['archivist', 'Biscuit']] as const) await api('POST', `/agents/${agents.find((a) => a.role === role)!.id}/name`, { name });
  const t = (await api('GET', '/templates')).find((v: any) => v.id === 'demo-festival');
  const m = await api('POST', '/missions', { template: t.id, objective: t.objective });
  await api('POST', `/missions/${m.id}/start`, { planHash: m.planHash, scopes: m.requiredScopes });
  let d: any;
  for (;;) { d = await api('GET', `/missions/${m.id}`); if (['completed', 'failed', 'cancelled'].includes(d.mission.state)) break; await wait(500); }
  if (d.mission.state !== 'completed') throw new Error(`The mission ended as ${d.mission.state}.`);
  const events: HiveEvent[] = await api('GET', `/missions/${m.id}/events`);
  const people = (await api('GET', '/snapshot')).agents.map(({ id, name, role, seed }: Agent) => ({ id, name, role, seed }));
  const result = (await api('GET', `/missions/${m.id}/artifacts/${d.artifacts.findLast((a: any) => a.kind === 'deliverable').id}`)).text;
  const from = events[0]!.at;
  const record = { version: (await api('GET', '/snapshot')).version, recorded: new Date().toISOString().slice(0, 10), mission: { id: m.id, title: d.mission.title, objective: d.mission.objective, usage: d.mission.usage }, agents: people, events: events.map((e) => ({ ...e, at: e.at - from })), result };
  writeFileSync(join(root, 'site/festival.json'), `${JSON.stringify(record)}\n`);
  console.log(`${events.length} events, ${Math.round((events.at(-1)!.at - from) / 1000)} seconds, ${people.length} agents, ${Math.round(JSON.stringify(record).length / 1000)} KB`);
} finally { child.kill('SIGTERM'); rmSync(dir, { recursive: true, force: true }); }
