import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { HiveError } from '../../src/server/errors.ts';
import { tempDir } from './helpers.ts';

export const FAKE = join(import.meta.dirname, '../support/fake-tool/claude');
export const CODE = 'export const add = (a, b) => a - b;\n';
const CHECK = "import assert from 'node:assert';\nimport { add } from './sum.js';\nassert.equal(add(2, 3), 5);\n";

/** A tiny project with a mistake and a test that finds it, in a temporary folder. */
export function project(t: TestContext, git = true): string {
  const dir = join(realpathSync(tempDir(t)), 'my project');
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}\n');
  writeFileSync(join(dir, 'sum.js'), CODE);
  writeFileSync(join(dir, 'check.js'), CHECK);
  writeFileSync(join(dir, 'src/über uns.txt'), 'Grüße\n');
  if (git) execFileSync('git', ['init', '-q', dir]);
  return dir;
}
/** A file that belongs to nobody and that a tool must not reach. */
export function decoy(t: TestContext): string {
  const path = join(realpathSync(tempDir(t)), 'other.txt');
  writeFileSync(path, 'private');
  return path;
}
export const code = (c: string, words = /./) => (e: unknown) => e instanceof HiveError && e.code === c && words.test(e.message);
