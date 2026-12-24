import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_SETTINGS, HARNESS_IDS } from '../../src/shared/contracts.ts';
import { guardAvailable } from '../../src/harness/guard.ts';
import { cleanEnv, runProgram } from '../../src/harness/process.ts';
import { HARNESSES, findProgram, inspect } from '../../src/harness/registry.ts';
import { runHarness, type HarnessOrder } from '../../src/harness/run.ts';
import { HiveError } from '../../src/server/errors.ts';
import { until } from './helpers.ts';
import { FAKE, code, decoy, project } from './projects.ts';

const mac = { skip: guardAvailable() ? false : 'needs the macOS sandbox' };
const order = (model: string, more: Partial<HarnessOrder> = {}): HarnessOrder => ({ harness: HARNESSES.claude, settings: { ...DEFAULT_SETTINGS.harnesses.claude, enabled: true, source: 'account', model, path: FAKE }, access: 'none', prompt: 'Hello', schema: null, workspace: null, patches: [], local: null, signal: AbortSignal.timeout(20_000), ...more });

test('an external tool gets no keys, and only the variables it needs', async () => {
  const env = cleanEnv({ EXTRA: '1' }, false, { PATH: '/bin', HOME: '/h', ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: 'k', AWS_SECRET_ACCESS_KEY: 'k', HIVE_OPENAI_API_KEY: 'k', SSH_AUTH_SOCK: '/s', NODE_OPTIONS: '--require x', CODEX_HOME: '/c' });
  assert.deepEqual(Object.keys(env).sort(), ['EXTRA', 'GIT_TERMINAL_PROMPT', 'HOME', 'NO_COLOR', 'PATH', 'TERM']);
  process.env.ANTHROPIC_API_KEY = 'must-not-travel';
  try {
    const seen = JSON.parse((await runHarness(order('env', { lineage: 'msn_1:0' }))).text);
    assert.equal(seen.ANTHROPIC_API_KEY, undefined);
    assert.equal(seen.HIVE_LINEAGE, 'msn_1:0');
    assert.match(seen.TMPDIR, /hive-job-/);
  } finally { delete process.env.ANTHROPIC_API_KEY; }
});

test('the prompt never appears in the process list, and text cannot become an argument', async () => {
  const args: string[] = JSON.parse((await runHarness(order('args', { prompt: '--permission-mode other; echo $PATH `id`' }))).text);
  assert.ok(args.every((a) => !a.includes('echo')));
  assert.ok(args.includes('--restricted') && args.includes('--strict-mcp-config'));
});

test('each kind of failure of a tool gets its own name', async () => {
  await assert.rejects(runHarness(order('crash')), code('worker_crashed', /code 3.*Something broke/));
  await assert.rejects(runHarness(order('garbage')), code('invalid_output', /without an answer/));
  await assert.rejects(runHarness(order('silent')), code('invalid_output'));
  await assert.rejects(runHarness(order('signedout')), (e: unknown) => code('forbidden', /sign in/)(e) && !(e as HiveError).retryable);
  await assert.rejects(runHarness(order('limit')), code('provider_unavailable', /no capacity/));
  await assert.rejects(runHarness(order('fix', { settings: { ...order('x').settings, path: '/nowhere/claude' } })), code('forbidden', /not installed/));
});

test('endless output ends the program', async () => { await assert.rejects(runHarness(order('flood')), code('limit_exceeded')); });

test('a program that ignores the polite signal is ended together with its children', async () => {
  const stop = new AbortController();
  let pid = 0; let folder = ''; let signs = 0;
  const going = runHarness(order('hang', { signal: stop.signal, onJob: (f, p) => { folder = f; if (p) pid = p; }, onSign: () => { signs++; } }));
  going.catch(() => { /* looked at below */ });
  await until(() => signs > 2);
  const group = () => execFileSync('ps', ['-axo', 'pid=,pgid=']).toString().split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter(([, g]) => g === pid).length;
  assert.ok(group() >= 2, 'the tool has a child');
  stop.abort(new HiveError('cancelled', 'Enough.'));
  await assert.rejects(going, code('cancelled'));
  assert.equal(group(), 0);
  assert.equal(existsSync(folder), false);
});

test('a time limit ends a silent program', async () => {
  const stop = new AbortController();
  setTimeout(() => stop.abort(new HiveError('timeout', 'Too long.')), 150);
  await assert.rejects(runProgram({ file: '/bin/sleep', args: ['30'], cwd: '/', env: {}, signal: stop.signal, maxOutput: 100 }), code('timeout'));
});

test('a program that cannot start is reported', async () => {
  await assert.rejects(runProgram({ file: '/nowhere/tool', args: [], cwd: '/', env: {}, signal: AbortSignal.timeout(5000), maxOutput: 100 }), code('provider_unavailable'));
});

test('the sandbox hides the home folder and the temporary files of others, and allows no writing outside', mac, async (t) => {
  // Only decoys made for this test are written to. In the home folder the tool tries to read, nothing more.
  const other = decoy(t);
  const seen = (await runHarness(order('peek', { access: 'write', workspace: project(t), prompt: `READ:${other} WRITE:${other} READ:${join(import.meta.dirname, '../../package.json')}` }))).text;
  assert.equal(seen, 'EPERM EPERM EPERM');
  assert.equal(readFileSync(other, 'utf8'), 'private');
});

test('only a program with the expected name can be entered', () => {
  assert.equal(findProgram('claude', FAKE), FAKE);
  assert.throws(() => findProgram('claude', '/bin/sh'), code('invalid_input'));
  assert.throws(() => findProgram('claude', 'claude'), code('invalid_input'));
  assert.equal(findProgram('claude', '/nowhere/claude'), null);
  assert.equal(findProgram('no-such-program-here'), null);
});

test('the check of a tool keeps no personal data', async () => {
  const s = await inspect('claude', FAKE);
  assert.deepEqual([s.installed, s.version, s.login, s.problem], [true, '9.9.9', 'Signed in with a subscription', null]);
  assert.ok(!JSON.stringify(s).includes('someone@'));
  assert.match((await inspect('claude', '/nowhere/claude')).problem!, /no program/);
});

test('every adapter is complete and never asks for unlimited access', () => {
  for (const id of HARNESS_IDS) {
    const h = HARNESSES[id];
    assert.equal(h.id, id);
    for (const access of ['none', 'read', 'write'] as const) for (const local of [null, { url: 'http://127.0.0.1:1', model: 'm', contextTokens: 8192 }]) {
      const l = h.prepare({ prompt: 'SECRET PROMPT', access, cwd: '/j/work', tmp: '/j/tmp', state: '/j/state', config: '/j/config', model: null, local, schema: null, program: ['/p'], home: '/Users/x' });
      assert.equal(l.stdin, 'SECRET PROMPT');
      assert.ok(!l.args.join(' ').includes('SECRET PROMPT'));
      assert.doesNotMatch(l.args.join(' '), /dangerously|bypass|--yolo|--auto\b|danger-full-access|skip-permissions/i);
      for (const f of l.files ?? []) assert.match(f.path, /^\/j\//);
      if (local) assert.equal(l.own, undefined, `${id} touches its own files although it works locally`);
    }
  }
});

test('recorded output of the real programs is understood', () => {
  const dir = join(import.meta.dirname, '../fixtures/tools');
  for (const id of HARNESS_IDS) {
    const reader = HARNESSES[id].reader();
    const events = readFileSync(join(dir, `${id}.jsonl`), 'utf8').split('\n').filter(Boolean).flatMap((l) => reader.line(JSON.parse(l)));
    events.push(...(reader.end?.() ?? []));
    const final = events.filter((e) => e.kind === 'final');
    assert.equal(final.length, 1, id);
    assert.match(final[0]!.kind === 'final' ? final[0]!.text : '', /adding|\+/, id);
    assert.ok(events.some((e) => e.kind === 'tool'), id);
    assert.ok(events.some((e) => e.kind === 'usage' && e.prompt > 0 && e.completion > 0), id);
    assert.ok(!events.some((e) => e.kind === 'error'), id);
    // Lines nobody expected must not break a run.
    for (const odd of [{}, { type: 'assistant' }, { type: 'item.completed' }, { type: 'message_end' }, { type: 'step_finish' }, { type: 'tool_use' }, { type: 'new-in-the-next-version', item: null }]) assert.doesNotThrow(() => HARNESSES[id].reader().line(odd), `${id} ${JSON.stringify(odd)}`);
  }
});

