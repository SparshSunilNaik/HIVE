/**
 * Lets each installed coding tool repair a small mistake with a real model on this computer, through a whole mission.
 * Slow. Usage: node test/model/tools.ts [tool ...]   HIVE_MODEL and HIVE_PI may name a model and the path of Pi.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HARNESS_IDS, type HarnessId } from '../../src/shared/contracts.ts';
import { HARNESSES, findProgram } from '../../src/harness/registry.ts';
import { Db } from '../../src/server/db.ts';
import { Engine } from '../../src/server/engine.ts';

const wanted = process.argv.slice(2) as HarnessId[];
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'hive-real-')));
const project = join(dir, 'project');
const data = join(dir, 'data');
mkdirSync(project);
mkdirSync(data);
writeFileSync(join(project, 'package.json'), '{"type":"module"}\n');
writeFileSync(join(project, 'sum.js'), 'export function add(a, b) {\n  return a - b;\n}\n');
writeFileSync(join(project, 'check.js'), "import assert from 'node:assert';\nimport { add } from './sum.js';\nassert.equal(add(2, 3), 5);\nconsole.log('ok');\n");
const db = new Db(join(data, 'hive.db'));
const engine = new Engine(db, { dataDir: data });
const model = process.env.HIVE_MODEL ?? 'qwen3:4b';
const on = { ...engine.settings.harnesses.claude, enabled: true, source: 'local' as const, model, timeoutMinutes: 10 };
engine.saveSettings({ ...engine.settings, pauseOnPressure: false, contextTokens: 32_768, harnesses: { claude: on, codex: on, opencode: on, pi: { ...on, path: process.env.HIVE_PI ?? '' } } });
for (const id of HARNESS_IDS) {
  if (wanted.length && !wanted.includes(id)) continue;
  if (!findProgram(HARNESSES[id].command, engine.settings.harnesses[id].path)) { console.log(`${id}: not installed`); continue; }
  const from = Date.now();
  const m = await engine.create({ template: 'change', objective: 'The function add in sum.js subtracts. Edit the file sum.js so that add returns a + b.', workspace: project, crew: [id], reviewer: null, testCommand: 'node check.js', budget: { maxHarnessRuns: 4 } });
  engine.start(m.id, m.planHash!, m.requiredScopes);
  const end = await engine.finished(m.id, true);
  console.log(JSON.stringify({ id, state: end.state, outcome: end.outcome, error: end.error, seconds: Math.round((Date.now() - from) / 1000), runs: end.usage.harnessRuns, tokens: end.usage.harnessTokens, attempts: db.all('SELECT t.key, a.state, a.error, a.info FROM attempts a JOIN tasks t ON t.id = a.task_id WHERE t.mission_id = ? AND t.executor = \'harness\'', m.id) }));
  if (end.state === 'paused') engine.cancel(m.id);
}
await engine.close();
db.close();
rmSync(dir, { recursive: true, force: true });
