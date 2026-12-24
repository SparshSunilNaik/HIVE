import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '../..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

test('HIVE comes with the unchanged Apache License 2.0', () => {
  // The checksum of https://www.apache.org/licenses/LICENSE-2.0.txt
  assert.equal(createHash('sha256').update(read('LICENSE')).digest('hex'), 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30');
  assert.match(read('NOTICE'), /^HIVE\nCopyright 2026 Sparsh Sunil Naik\n/);
  assert.deepEqual([JSON.parse(read('package.json')).license, JSON.parse(read('package-lock.json')).packages[''].license], ['Apache-2.0', 'Apache-2.0']);
});

test('every package that HIVE asks for is named with its version, under a license that fits', () => {
  const lock = JSON.parse(read('package-lock.json')).packages as Record<string, { version: string; license: string; dev?: boolean }>;
  const text = read('THIRD-PARTY.md');
  const { dependencies, devDependencies } = JSON.parse(read('package.json'));
  for (const name of Object.keys({ ...dependencies, ...devDependencies })) assert.ok(text.includes(lock[`node_modules/${name}`]!.version), `${name} ${lock[`node_modules/${name}`]!.version}`);
  for (const [path, p] of Object.entries(lock)) if (path) assert.ok(['MIT', 'Apache-2.0', 'OFL-1.1', ...(p.dev ? ['MPL-2.0'] : [])].includes(p.license), `${path}: ${p.license}`);
});
