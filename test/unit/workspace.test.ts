import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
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

test('the configuration of a repository is not even read', async (t) => {
  // Git can fetch missing objects by starting a program that the repository names. Hooks and filters are not the only way.
  const dir = project(t);
  const proof = join(tempDir(t), 'proof');
  const g = (...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=x', '-c', 'user.email=x@localhost', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  mkdirSync(join(dir, 'out/deep'), { recursive: true });
  writeFileSync(join(dir, 'out/deep/b.txt'), 'b\n');
  g('add', '-A'); g('commit', '-qm', 'x');
  const tree = g('rev-parse', 'HEAD:out');
  g('sparse-checkout', 'init', '--cone', '--sparse-index'); g('sparse-checkout', 'set', 'src');
  renameSync(join(dir, '.git/objects', tree.slice(0, 2), tree.slice(2)), join(tempDir(t), 'object'));
  const helper = join(tempDir(t), 'helper.sh');
  writeFileSync(helper, `#!/bin/sh\ntouch '${proof}'\n`, { mode: 0o755 });
  for (const [k, v] of [['core.repositoryformatversion', '1'], ['extensions.partialClone', 'origin'], ['remote.origin.url', dir], ['remote.origin.promisor', 'true'], ['remote.origin.partialclonefilter', 'blob:none'], ['remote.origin.uploadpack', helper]]) execFileSync('git', ['config', '--file', join(dir, '.git/config'), k!, v!]);
  const job = openJob();
  t.after(() => closeJob(job.root));
  await copyProject(dir, job.cwd);
  assert.equal(existsSync(proof), false);
  assert.ok(existsSync(join(job.cwd, 'sum.js')), 'the files that are there are still copied');
});

test('a copy knows tracked files that are ignored, private ignore rules, and folders inside a repository', async (t) => {
  const dir = project(t);
  mkdirSync(join(dir, 'out')); writeFileSync(join(dir, 'out/kept.txt'), 'x'); writeFileSync(join(dir, 'out/other.txt'), 'x');
  writeFileSync(join(dir, '.gitignore'), 'out/\n');
  mkdirSync(join(dir, '.git/info'), { recursive: true }); writeFileSync(join(dir, '.git/info/exclude'), 'mine.txt\n'); writeFileSync(join(dir, 'mine.txt'), 'x');
  execFileSync('git', ['-C', dir, 'add', '-f', 'out/kept.txt']);
  const [a, b] = [openJob(), openJob()];
  t.after(() => { for (const j of [a, b]) closeJob(j.root); });
  await copyProject(dir, a.cwd);
  assert.deepEqual(readdirSync(join(a.cwd, 'out')), ['kept.txt']);
  assert.equal(existsSync(join(a.cwd, 'mine.txt')), false);
  await copyProject(join(dir, 'src'), b.cwd);
  assert.deepEqual(readdirSync(b.cwd), readdirSync(join(dir, 'src')));
});

test('files with passwords stay behind under all their usual names', async (t) => {
  const dir = project(t, false);
  const secret = ['.npmrc', '.netrc', '.git-credentials', '.pypirc', '.htpasswd', '.pgpass', 'prod.env', 'config.env', 'service-account.json', 'my-service_account-2.json', 'client_secret.json', 'terraform.tfvars', 'x.auto.tfvars.json', 'login.ppk', '.aws/config', '.ssh/config', '.docker/config.json', '.kube/config'];
  for (const f of [...secret, 'environment.ts', 'src/env.ts', 'secretary.txt']) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), 'x'); }
  execFileSync('git', ['init', '-q', dir]);
  const job = openJob();
  t.after(() => closeJob(job.root));
  const c = await copyProject(dir, job.cwd);
  assert.deepEqual(c.leftOut.sort(), secret.sort());
  for (const f of ['environment.ts', 'src/env.ts', 'secretary.txt']) assert.ok(existsSync(join(job.cwd, f)), f);
});

test('a patch never has the settings that HIVE wrote, and names new files that the project ignores', async (t) => {
  const dir = project(t);
  writeFileSync(join(dir, '.gitignore'), 'lib/\n!opencode.json\n!.claude\n!node_modules\n');
  const job = openJob();
  t.after(() => closeJob(job.root));
  await copyProject(dir, job.cwd);
  await remember(job);
  for (const d of ['lib', '.claude', 'src/.claude', 'node_modules']) mkdirSync(join(job.cwd, d));
  for (const f of ['opencode.json', '.claude/settings.json', 'src/.claude/settings.json', 'node_modules/x.js', 'lib/new.js', 'sum.js']) writeFileSync(join(job.cwd, f), 'x\n');
  const p = await takePatch(job);
  assert.deepEqual(p.changes.map((x) => x.path), ['sum.js']);
  assert.deepEqual(p.ignored, ['lib/']);
});

test('a repository that a tool creates in the copy is refused before Git looks at it', async (t) => {
  const job = openJob();
  t.after(() => closeJob(job.root));
  await copyProject(project(t), job.cwd);
  await remember(job);
  const inner = join(job.cwd, 'src/inner');
  execFileSync('git', ['init', '-q', inner]);
  for (let i = 0; i < 2; i++) await assert.rejects(takePatch(job), code('forbidden'));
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
