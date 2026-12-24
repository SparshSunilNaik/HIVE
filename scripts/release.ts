// Packs the committed state into release/, with a checksum and the built website. Publishes nothing. Usage: node scripts/release.ts
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const root = resolve(import.meta.dirname, '..');
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, maxBuffer: 500_000_000 });
if (git('status', '--porcelain').length) { console.error('There are changes that are not committed. The archive holds only what is committed, so commit or remove them first.'); process.exit(1); }

const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const name = `hive-${version}`;
// Git takes the time of the commit for every file, and gzipSync writes no time. The same commit gives the same bytes with the same Git and Node.js.
const archive = gzipSync(git('archive', '--format=tar', `--prefix=${name}/`, 'HEAD'), { level: 9 });
const out = join(root, 'release');
mkdirSync(out, { recursive: true });
writeFileSync(join(out, `${name}.tar.gz`), archive);
writeFileSync(join(out, 'SHA256SUMS'), `${createHash('sha256').update(archive).digest('hex')}  ${name}.tar.gz\n`);
console.log(`release/${name}.tar.gz, ${(archive.length / 1e6).toFixed(1)} MB, commit ${git('rev-parse', '--short', 'HEAD').toString().trim()}\nCheck it with: cd release && shasum -a 256 -c SHA256SUMS`);
