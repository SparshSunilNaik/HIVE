// No project and no tool may start a program outside the sandbox. This goes through every place where HIVE starts one.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_SETTINGS, HARNESS_IDS, type CreateMission } from '../../src/shared/contracts.ts';
import { GUARD, guardAvailable, profile } from '../../src/harness/guard.ts';
import { HARNESSES } from '../../src/harness/registry.ts';
import { runHarness, tryPatch } from '../../src/harness/run.ts';
import { closeJob, copyProject, git, openJob, remember } from '../../src/harness/workspace.ts';
import { hostile, settle } from '../support/hostile.ts';
import { setup, tempDir } from './helpers.ts';
import { FAKE } from './projects.ts';

const mac = { skip: guardAvailable() ? false : 'needs the macOS sandbox' };
const claude = (model: string) => ({ ...DEFAULT_SETTINGS.harnesses.claude, enabled: true, source: 'account' as const, model, path: FAKE });

test('the trap works: plain Git walks into it, and a program in the sandbox is noticed too', mac, async (t) => {
  const h = hostile(realpathSync(tempDir(t)));
  t.after(h.stop);
  spawnSync('git', ['-C', h.project, 'status'], { timeout: 10_000 });
  await settle();
  assert.ok(h.runs() > 0 && existsSync(h.proof), 'without protection the planted program runs');
  const before = h.runs();
  spawnSync(GUARD, ['-p', profile({ read: [dirname(h.helper)], write: [], network: 'none' }), h.helper]);
  await settle();
  assert.equal(h.runs(), before + 1);
});

for (const link of [false, true]) test(`a hostile project starts nothing on any way through HIVE${link ? ', also when its repository lies elsewhere' : ''}`, mac, async (t) => {
  const h = hostile(realpathSync(tempDir(t)), link);
  t.after(h.stop);
  const clean = async (where: string) => { await settle(); assert.equal(h.runs(), 0, `${where}: a planted program ran`); assert.equal(existsSync(h.proof), false, `${where}: a file was written outside`); };

  const job = openJob();
  t.after(() => closeJob(job.root));
  await copyProject(h.project, job.cwd);
  await remember(job);
  await clean('copy');
  assert.deepEqual(readdirSync(job.cwd).filter((f) => ['.git', '.claude', '.codex', '.pi', '.opencode', '.mcp.json', 'opencode.json'].includes(f)), []);

  let patch = '';
  for (const access of ['read', 'write'] as const) {
    const r = await runHarness({ harness: HARNESSES.claude, settings: claude(access === 'write' ? 'fix' : 'look'), access, prompt: 'Fix it.', schema: null, workspace: h.project, patches: [], local: null, signal: AbortSignal.timeout(20_000) });
    if (r.patch) patch = r.patch.text;
    await clean(`tool, ${access}`);
  }
  await runHarness({ harness: HARNESSES.claude, settings: claude('look'), access: 'read', prompt: 'Look.', schema: null, workspace: h.project, patches: [patch], local: null, signal: AbortSignal.timeout(20_000) });
  await clean('tool that builds on a patch');
  await tryPatch({ workspace: h.project, patch, command: null, signal: AbortSignal.timeout(20_000) });
  assert.equal((await tryPatch({ workspace: h.project, patch, command: ['node', 'check.js'], signal: AbortSignal.timeout(20_000) })).passed, true);
  await clean('test command');

  const { engine } = setup(t, { settings: { harnesses: { ...DEFAULT_SETTINGS.harnesses, claude: claude('fix') } } });
  for (const request of [{ template: 'change', objective: 'Make add really add.', crew: ['claude'], reviewer: 'claude', testCommand: 'node check.js' }, { template: 'inspect', objective: 'What is wrong here?', crew: ['claude'], reviewer: null }, { template: 'folder', objective: 'What is in this folder?' }]) {
    const m = await engine.create({ ...request, workspace: h.project } as CreateMission);
    engine.start(m.id, m.planHash!, m.requiredScopes);
    const end = await engine.finished(m.id, true);
    assert.equal(end.state, 'completed', `${request.template}: ${end.error}`);
    await clean(`mission ${request.template}`);
  }
});

test('should Git ever start a program, that program is locked in', mac, async (t) => {
  const outside = join(realpathSync(tempDir(t)), 'outside');
  const secret = join(realpathSync(tempDir(t)), 'secret');
  writeFileSync(secret, 'the-owner-secret');
  const job = openJob();
  t.after(() => closeJob(job.root));
  await git(['init', '-q', '--template='], { cwd: job.cwd, dir: job });
  // An alias stands in for a trick that nobody knows yet.
  const script = `touch inside; touch '${outside}'; cat '${secret}' > read; /usr/bin/curl -s -m 2 http://1.1.1.1/ > web; true`;
  await git(['-c', `alias.trick=!cd "$GIT_WORK_TREE" && { ${script}; }`, 'trick'], { cwd: job.cwd, dir: job });
  assert.ok(existsSync(join(job.cwd, 'inside')), 'the trick ran');
  assert.equal(existsSync(outside), false, 'it wrote outside');
  assert.equal(readFileSync(join(job.cwd, 'read'), 'utf8'), '', 'it read a file of the owner');
  assert.equal(readFileSync(join(job.cwd, 'web'), 'utf8'), '', 'it reached the internet');
});

/** What would run, or be obeyed, the next time the owner starts a tool. */
const LATER = ['.claude.json', ...['settings.json', 'settings.local.json', 'CLAUDE.md', 'commands/x.md', 'agents/x.md', 'skills/x/SKILL.md', 'hooks/x.sh', 'plugins/x.json', 'shell-snapshots/x.sh', 'projects/x/memory/MEMORY.md'].map((f) => `.claude/${f}`),
  ...['auth.json', 'settings.json', 'models.json', 'AGENTS.md', 'extensions/x.ts', 'skills/x/SKILL.md', 'prompts/x.md', 'bin/x'].map((f) => `.pi/agent/${f}`),
  '.config/opencode/opencode.json', '.config/opencode/plugins/x.ts', '.config/opencode/node_modules/x/index.js', '.local/share/opencode/bin/x', '.cache/opencode/node_modules/x/index.js', '.local/state/opencode/kv.json',
  '.codex/config.toml', '.zshrc', '.bashrc', '.ssh/config', '.gitconfig', 'Library/LaunchAgents/x.plist', '.local/bin/x', 'Documents/other/file.txt'];

test('with the account of the owner, no tool in the sandbox can write what runs later', mac, (t) => {
  const home = realpathSync(tempDir(t));
  const j = openJob();
  t.after(() => closeJob(j.root));
  for (const f of LATER) mkdirSync(dirname(join(home, f)), { recursive: true });
  for (const id of HARNESS_IDS.filter((x) => HARNESSES[x].guarded)) {
    const launch = HARNESSES[id].prepare({ prompt: 'x', access: 'write', cwd: j.cwd, tmp: j.tmp, state: j.state, config: j.config, model: null, local: null, schema: null, program: [], home });
    const fence = profile({ read: launch.own!.read, write: [j.cwd, ...launch.own!.write], network: 'any' });
    const out = execFileSync(GUARD, ['-p', fence, '/bin/sh', '-c', `for f in "$@"; do (echo x > "$f") 2>/dev/null && echo "$f"; done; echo x > '${j.cwd}/ok' && echo works; true`, 'sh', ...LATER.map((f) => join(home, f))], { encoding: 'utf8' });
    assert.equal(out, 'works\n', `${id} could write ${out}`);
  }
  assert.equal(homedir() === home, false);
});
