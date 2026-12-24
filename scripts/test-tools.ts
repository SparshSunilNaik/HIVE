/** Runs the tests with the installed coding tools, one process per tool, so that they do not wait for each other. */
import { spawn } from 'node:child_process';
import { HARNESS_IDS } from '../src/shared/contracts.ts';
import { HARNESSES } from '../src/harness/registry.ts';

const only = process.argv.slice(2);
const codes = await Promise.all(HARNESS_IDS.filter((id) => !only.length || only.includes(id)).map((id) => new Promise<number>((resolve) => {
  const child = spawn(process.execPath, ['--test', '--test-reporter=spec', `--test-name-pattern=^${HARNESSES[id].label}$`, 'test/tools/real.test.ts', 'test/tools/clients.test.ts', 'test/tools/hostile.test.ts'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.on('close', (code) => { console.log(out.replace(/^ℹ (suites|cancelled|todo|duration_ms).*\n/gm, '')); resolve(code ?? 1); });
})));
process.exit(codes.some(Boolean) ? 1 : 0);
