// Runs experiments of the laboratory in a throwaway engine and saves the results for the website and the documents.
// Usage: node scripts/lab-results.ts [suite ...]   Suites with a model need a model server on this computer.
// HIVE_MODEL names the model, HIVE_REPEATS the number of repeats. Let nothing else run. The load before the start is saved too.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, loadavg, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { HARNESS_IDS } from '../src/shared/contracts.ts';
import { Db } from '../src/server/db.ts';
import { Engine } from '../src/server/engine.ts';
import { Lab, SUITES } from '../src/server/lab.ts';

const file = join(resolve(import.meta.dirname, '..'), 'site/results.json');
const wanted = process.argv.slice(2);
const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { suites: {} };
const db = new Db(':memory:');
const engine = new Engine(db, {});
const on = { ...engine.settings.harnesses.claude, enabled: true, source: 'local' as const };
engine.saveSettings({ ...engine.settings, pauseOnPressure: false, contextTokens: 32_768, defaultModel: process.env.HIVE_MODEL ?? '', harnesses: Object.fromEntries(HARNESS_IDS.map((h) => [h, { ...on, path: process.env[`HIVE_${h.toUpperCase()}`] ?? '' }])) as never });
const lab = new Lab(engine);
for (const s of SUITES.filter((v) => (wanted.length ? wanted.includes(v.id) : v.mode !== 'live'))) {
  const load = Math.round(loadavg()[0]! * 10) / 10;
  // One short call first, so that loading the model does not count against the first condition.
  if (s.mode === 'live') await engine.provider().generate({ model: process.env.HIVE_MODEL ?? '', system: '', prompt: 'Say hello.', maxTokens: 1500, temperature: 0, seed: 1, contextTokens: 32_768, keepAlive: '10m' }, AbortSignal.timeout(120_000), () => {});
  await lab.start(s.id, Number(process.env.HIVE_REPEATS) || undefined);
  while (lab.running) await new Promise((r) => setTimeout(r, 200));
  const e = lab.list().find((x) => x.suite === s.id)!;
  console.log(`${s.title} (${e.state}${e.error ? `: ${e.error}` : ''})`);
  for (const f of e.findings) console.log(`  ${f}`);
  if (e.state !== 'completed') { process.exitCode = 1; continue; }
  saved.suites[s.id] = { title: s.title, mode: e.mode, model: e.model, repeats: e.repeats, load, date: new Date().toISOString().slice(0, 10), findings: e.findings, results: e.results.map(({ runs: _, ...r }) => ({ ...r, wallMs: Math.round(r.wallMs), minMs: Math.round(r.minMs), maxMs: Math.round(r.maxMs), idleMs: Math.round(r.idleMs), cpuMs: Math.round(r.cpuMs) })) };
}
saved.computer = `${process.platform === 'darwin' ? spawnSync('sysctl', ['-n', 'machdep.cpu.brand_string'], { encoding: 'utf8' }).stdout.trim() : cpus()[0]!.model}, ${Math.round(totalmem() / 2 ** 30)} GB`;
writeFileSync(file, `${JSON.stringify(saved, null, 1)}\n`);
await engine.close();
db.close();
