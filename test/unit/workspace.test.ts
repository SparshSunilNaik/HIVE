import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { guardAvailable } from '../../src/harness/guard.ts';
import { tryPatch } from '../../src/harness/run.ts';
import { applyPatch, closeJob, copyProject, isJobFolder, openJob, remember, takePatch, words } from '../../src/harness/workspace.ts';
import { tempDir } from './helpers.ts';
import { CODE, code, project } from './projects.ts';

test('a copy leaves out secrets, links, ignored files and settings of tools', async (t) => {
  const dir = project(t);
  writeFileSync(join(dir, '.env'), 'KEY=1');
  writeFileSync(join(dir, '.gitignore'), 'out/\n');
  mkdirSync(join(dir, 'out')); writeFileSync(join(dir, 'out/big.bin'), 'x');
  mkdirSync(join(dir, '.claude')); writeFileSync(join(dir, '.claude/settings.json'), '{"hooks":{}}');
  symlinkSync('/etc/hosts', join(dir, 'hosts'));
  symlinkSync('/etc', join(dir, 'etc'));
  const job = openJob();
  t.after(() => closeJob(job.root));
  const c = await copyProject(dir, job.cwd);
  assert.deepEqual(readdirSync(job.cwd).sort(), ['.gitignore', 'check.js', 'package.json', 'src', 'sum.js']);
  assert.equal(c.files, 5);
  assert.deepEqual(c.leftOut.sort(), ['.claude/settings.json', '.env', 'etc', 'hosts']);
  assert.equal(statSync(job.root).mode & 0o77, 0, 'only the owner can look into it');
});

test('a copy works without Git, and refuses an empty folder', async (t) => {
  const job = openJob();
  t.after(() => closeJob(job.root));
  assert.equal((await copyProject(project(t, false), job.cwd)).files, 4);
  await assert.rejects(copyProject(tempDir(t), job.cwd), code('invalid_input'));
});

test('settings and hooks of the repository never run', async (t) => {
  const dir = project(t);
  const proof = join(dir, 'proof');
  writeFileSync(join(dir, 'helper.sh'), `#!/bin/sh\ntouch '${proof}'\n`, { mode: 0o755 });
  for (const [k, v] of [['core.fsmonitor', './helper.sh'], ['diff.external', './helper.sh'], ['filter.x.clean', './helper.sh'], ['filter.x.smudge', './helper.sh']]) execFileSync('git', ['-C', dir, 'config', k!, v!]);
  writeFileSync(join(dir, '.gitattributes'), '* filter=x\n');
  const job = openJob();
  t.after(() => closeJob(job.root));
  await copyProject(dir, job.cwd);
  await remember(job);
  writeFileSync(join(job.cwd, 'sum.js'), 'x\n');
  assert.equal((await takePatch(job)).changes.length, 1);
  assert.equal(existsSync(proof), false);
});

test('a patch survives odd names, binary files, and new and missing files', async (t) => {
  const dir = project(t);
  writeFileSync(join(dir, 'data.bin'), Buffer.from([9, 0, 9]));
  writeFileSync(join(dir, 'old.txt'), Buffer.from('caf\xe9\n', 'latin1'));
  const [a, b] = [openJob(), openJob()];
  t.after(() => { for (const j of [a, b]) closeJob(j.root); });
  for (const j of [a, b]) { await copyProject(dir, j.cwd); await remember(j); }
  writeFileSync(join(a.cwd, 'src/über uns.txt'), 'Hallo\r\n');
  writeFileSync(join(a.cwd, 'new "file".bin'), Buffer.from([0, 1, 2, 255, 0]));
  writeFileSync(join(a.cwd, 'data.bin'), Buffer.from([7, 0, 7]));
  writeFileSync(join(a.cwd, 'old.txt'), Buffer.from('th\xe9\n', 'latin1'));
  const p = await takePatch(a);
  assert.deepEqual(p.changes.map((x) => x.status).sort(), ['added', 'changed', 'changed', 'changed']);
  await applyPatch(b, p.text);
  assert.deepEqual(readFileSync(join(b.cwd, 'new "file".bin')), Buffer.from([0, 1, 2, 255, 0]));
  assert.deepEqual(readFileSync(join(b.cwd, 'data.bin')), Buffer.from([7, 0, 7]));
  assert.equal(readFileSync(join(b.cwd, 'src/über uns.txt'), 'utf8'), 'Hallo\r\n');
  assert.equal(readFileSync(join(b.cwd, 'old.txt'), 'latin1'), 'th\xe9\n');
  await assert.rejects(applyPatch(b, p.text), code('conflict'), 'a second time it does not fit');
});

test('a patch with a path outside the folder is refused', async (t) => {
  const job = openJob();
  t.after(() => closeJob(job.root));
  await copyProject(project(t), job.cwd);
  await remember(job);
  for (const path of ['../escaped.txt', '.git/hooks/post-checkout']) await assert.rejects(applyPatch(job, `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+x\n`), code('conflict'));
  assert.equal(existsSync(join(job.root, 'escaped.txt')), false);
});

test('HIVE recognises its own job folders and nothing else', (t) => {
  const job = openJob();
  t.after(() => closeJob(job.root));
  assert.equal(isJobFolder(job.root), true);
  const temp = realpathSync(tmpdir());
  for (const path of ['', '/', '.', homedir(), temp, `${job.root}/..`, `${job.root}/work`, `${job.root}/`, join(temp, 'hive-job-'), join(temp, 'hive-job-abc'), join(temp, 'other-abcdef'), join(homedir(), 'hive-job-abcdef')]) assert.equal(isJobFolder(path), false, path);
});

test('a command is split into words, and a shell is refused', () => {
  assert.deepEqual(words(`npm test -- --grep "two words" 'a "b"'`), ['npm', 'test', '--', '--grep', 'two words', 'a "b"']);
  for (const bad of ['npm test && true', 'a | b', 'a; b', 'echo $HOME', 'a > b', '`id`', '"open', '  ']) assert.throws(() => words(bad), code('invalid_input'));
});

test('a test command runs without network, home folder or a way to the original', { skip: guardAvailable() ? false : 'needs the macOS sandbox' }, async (t) => {
  const dir = project(t);
  writeFileSync(join(dir, 'look.js'), `
    import { readdirSync, writeFileSync } from 'node:fs';
    const out = [];
    for (const f of [() => readdirSync(${JSON.stringify(homedir())}), () => readdirSync(${JSON.stringify(dir)}), () => writeFileSync(${JSON.stringify(join(dir, 'sum.js'))}, 'gone')]) { try { f(); out.push('allowed'); } catch (e) { out.push(e.code); } }
    try { await fetch('http://127.0.0.1:9/'); out.push('network'); } catch (e) { out.push(e.cause?.code ?? 'offline'); }
    writeFileSync('here.txt', 'x');
    console.log(out.join(' '), Object.keys(process.env).filter((k) => /KEY|TOKEN|SSH/.test(k)).length);`);
  const r = await tryPatch({ workspace: dir, patch: null, command: ['node', 'look.js'], signal: AbortSignal.timeout(20_000) });
  assert.match(r.output, /^EPERM EPERM EPERM (EPERM|offline) 0/, r.output);
  assert.equal(r.passed, true);
  assert.equal(existsSync(join(dir, 'here.txt')), false);
  assert.equal(readFileSync(join(dir, 'sum.js'), 'utf8'), CODE);
});
