import { existsSync, statSync, statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_SETTINGS, HARNESS_IDS, VERSION, type Settings } from './shared/contracts.ts';
import { guardAvailable } from './harness/guard.ts';
import { HARNESSES, findProgram, inspect } from './harness/registry.ts';
import { dataDir, keyFile, root, running } from './local.ts';

export interface Finding { check: string; state: 'ok' | 'note' | 'problem'; detail: string }

/** Looks at everything HIVE needs. Changes nothing, starts nothing that stays, and prints no keys. */
export async function examine(): Promise<Finding[]> {
  const out: Finding[] = [];
  const add = (check: string, state: Finding['state'], detail: string) => out.push({ check, state, detail });
  const short = (path: string) => path.replace(homedir(), '~');
  const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
  add('Node.js', major > 22 || (major === 22 && minor >= 18) ? 'ok' : 'problem', `${process.versions.node}${major > 22 || (major === 22 && minor >= 18) ? '' : '. HIVE needs 22.18 or newer.'}`);
  add('Installation', existsSync(join(root, 'node_modules/preact')) ? 'ok' : 'problem', existsSync(join(root, 'node_modules/preact')) ? `HIVE ${VERSION} in ${short(root)}` : 'Some parts are missing. Run "npm install" in the HIVE folder.');
  const lock = await running();
  add('HIVE', lock ? 'ok' : 'note', lock ? `Running at http://127.0.0.1:${lock.port}` : 'Not running. Start it with "npm start".');

  let settings: Settings = DEFAULT_SETTINGS;
  const file = join(dataDir, 'hive.db');
  if (!existsSync(file)) add('Data', 'note', 'There is no data yet. HIVE creates it at the first start.');
  else try {
    const db = new DatabaseSync(file, { readOnly: true });
    const ok = (db.prepare('PRAGMA quick_check').get() as { quick_check: string }).quick_check === 'ok';
    const n = (db.prepare('SELECT count(*) AS n FROM missions').get() as { n: number }).n;
    const saved = db.prepare("SELECT value FROM settings WHERE key = 'settings'").get() as { value: string } | undefined;
    if (saved) settings = { ...settings, ...JSON.parse(saved.value) };
    db.close();
    add('Data', ok ? 'ok' : 'problem', ok ? `Healthy, ${n} ${n === 1 ? 'mission' : 'missions'}, ${Math.max(0.1, statSync(file).size / 1e6).toFixed(1)} MB in ${short(dataDir)}` : 'The database is damaged. Restore a backup: node src/cli.ts restore');
  } catch { add('Data', 'problem', 'The database cannot be opened.'); }
  for (const kind of ['access-key', 'client-key'] as const) {
    const path = keyFile(kind);
    if (existsSync(path)) { const open = (statSync(path).mode & 0o077) !== 0; add(kind === 'access-key' ? 'Access key' : 'Client key', open ? 'problem' : 'ok', open ? `Other users of this computer can read it. Run: chmod 600 "${short(path)}"` : 'Only you can read it.'); }
  }
  try { const s = statfsSync(existsSync(dataDir) ? dataDir : root); const free = s.bavail * s.bsize / 1e9; add('Disk', free < 2 ? 'problem' : 'ok', `${free.toFixed(0)} GB free`); } catch { /* not known everywhere */ }

  const url = settings.provider === 'openai' ? settings.openaiUrl : settings.ollamaUrl;
  if (settings.provider === 'fixture' || !url) add('Model server', 'note', 'None is set. Simulations and ordinary code work without one.');
  else try {
    const r = await fetch(settings.provider === 'ollama' ? `${url}/api/tags` : `${url.replace(/\/$/, '')}/models`, { signal: AbortSignal.timeout(3000), redirect: 'error', headers: process.env.HIVE_OPENAI_API_KEY && settings.provider === 'openai' ? { authorization: `Bearer ${process.env.HIVE_OPENAI_API_KEY}` } : {} });
    const v: any = await r.json();
    const names: string[] = (v.models ?? v.data ?? []).map((m: any) => m.name ?? m.id);
    add('Model server', names.length ? 'ok' : 'note', names.length ? `${new URL(url).host} has ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}` : `${new URL(url).host} answers but has no model.`);
  } catch { add('Model server', 'note', `${new URL(url).host} does not answer. Simulations and ordinary code work without it.`); }

  add('Git', findProgram('git') ? 'ok' : 'note', findProgram('git') ? 'Found' : 'Not found. Coding missions need it.');
  add('Sandbox', guardAvailable() ? 'ok' : 'note', guardAvailable() ? 'The macOS sandbox is available.' : 'HIVE uses the macOS sandbox. Without it, Pi and test commands are not available.');
  for (const s of await Promise.all(HARNESS_IDS.map((id) => inspect(id, settings.harnesses?.[id]?.path ?? '')))) {
    const on = settings.harnesses?.[s.id]?.enabled;
    add(HARNESSES[s.id].label, s.problem && on ? 'problem' : s.installed && !s.problem ? 'ok' : 'note', s.installed ? [s.version, s.login, s.problem, on ? 'turned on in HIVE' : 'not turned on in HIVE'].filter(Boolean).join(', ') : `Not installed. It is optional: ${HARNESSES[s.id].install}`);
  }
  return out;
}
