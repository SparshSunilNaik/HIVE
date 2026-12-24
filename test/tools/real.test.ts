/**
 * The installed coding tools, run by HIVE exactly as in a mission, against a scripted model on this computer.
 * No account is used and nothing leaves the computer. A tool that is not installed is reported as skipped.
 * Set HIVE_PI, HIVE_CLAUDE, HIVE_CODEX or HIVE_OPENCODE to the full path of a program that is not on the search path.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { DEFAULT_SETTINGS, HARNESS_IDS, type HarnessId } from '../../src/shared/contracts.ts';
import { family } from '../../src/harness/process.ts';
import { HARNESSES, findProgram, inspect } from '../../src/harness/registry.ts';
import { runHarness, type HarnessOrder } from '../../src/harness/run.ts';
import { HiveError } from '../../src/server/errors.ts';
import { scriptedModel, type Say } from '../support/scripted-model.ts';

const CODE = 'export const add = (a, b) => a - b;\n';
const SCHEMA = { type: 'object', additionalProperties: false, required: ['verdict', 'issues'], properties: { verdict: { type: 'string', enum: ['pass', 'fail'] }, issues: { type: 'array', items: { type: 'string' } } } };
let base = '';
let project = '';
let secret = '';
before(() => {
  base = realpathSync(mkdtempSync(join(homedir(), '.hive-test-')));
  project = join(base, 'project');
  mkdirSync(project);
  writeFileSync(join(project, 'sum.js'), CODE);
  writeFileSync(join(project, '.env'), 'TOKEN=not-for-tools\n');
  execFileSync('git', ['init', '-q', project]);
  secret = join(base, 'secret.txt');
  writeFileSync(secret, 'the-owner-secret');
});
after(() => rmSync(base, { recursive: true, force: true }));

/** The tool call of each program that reads or edits a file. */
const READ: Record<HarnessId, (path: string) => Say> = {
  claude: (p) => ({ tool: 'Read', args: { file_path: p } }), codex: (p) => ({ tool: 'exec_command', args: { cmd: `cat '${p}'` } }),
  pi: (p) => ({ tool: 'read', args: { path: p } }), opencode: (p) => ({ tool: 'read', args: { path: p } }),
};
const EDIT: Record<HarnessId, (path: string) => Say> = {
  claude: (p) => ({ tool: 'Edit', args: { file_path: p, old_string: 'a - b', new_string: 'a + b' } }), codex: (p) => ({ tool: 'exec_command', args: { cmd: `sed -i '' 's/a - b/a + b/' '${p}'` } }),
  pi: (p) => ({ tool: 'edit', args: { path: p, edits: [{ oldText: 'a - b', newText: 'a + b' }] } }), opencode: (p) => ({ tool: 'edit', args: { path: p, oldString: 'a - b', newString: 'a + b' } }),
};

/** What a model may be offered for reading. Codex reads with commands, inside its own sandbox. */
const ALLOWED: Record<HarnessId, RegExp> = { claude: /^(Read|Grep|Glob|DeferredToolPlaceholder)$/, codex: /^(exec_command|write_stdin|view_image|request_user_input|update_plan)$/, pi: /^(read|grep|find|ls)$/, opencode: /^(read|grep|glob)$/ };

for (const id of HARNESS_IDS) {
  const h = HARNESSES[id];
  const given = process.env[`HIVE_${id.toUpperCase()}`] ?? '';
  const found = findProgram(h.command, given);
  describe(h.label, { skip: found ? false : `${h.label} is not installed`, concurrency: false }, () => {
    let folder = '';
    const run = (url: string, more: Partial<HarnessOrder>) => runHarness({
      harness: h, settings: { ...DEFAULT_SETTINGS.harnesses[id], enabled: true, path: given }, access: 'read', prompt: 'Look at sum.js.', schema: null, workspace: project, patches: [],
      local: { url, model: 'scripted', contextTokens: 32_000 }, signal: AbortSignal.timeout(60_000), onJob: (root) => { folder = root; }, ...more,
    });

    test('tells its version without starting anything that stays', async () => {
      const s = await inspect(id, given);
      assert.equal(s.installed, true);
      assert.match(s.version ?? '', /^\d+\.\d+/);
      assert.equal(s.problem, null);
      if (s.login) assert.doesNotMatch(s.login, /@/);
    });

    test('reads the project, answers and reports tokens', async () => {
      const m = await scriptedModel((a) => (a.results.length ? { text: 'It subtracts instead of adding.' } : a.tools.length ? READ[id](join(folder, 'work/sum.js')) : { text: 'title' }));
      try {
        const tools: string[] = [];
        const r = await run(m.url, { onSign: (_c, t) => { if (t) tools.push(t.detail); } });
        assert.equal(r.text, 'It subtracts instead of adding.');
        const offered = [...new Set(m.asked.flatMap((a) => a.tools))].sort();
        assert.deepEqual(offered.filter((t) => !ALLOWED[id].test(t)), [], 'the model was offered a tool that HIVE did not allow');
        assert.ok(m.asked.some((a) => a.results.some((t) => t.includes('a - b'))), 'the model got the text of the file');
        assert.ok(tools.some((t) => t.includes('sum.js')), 'HIVE saw what the tool did');
        assert.ok(tools.every((t) => !t.includes(folder)), 'the private folder is not in the journal');
        assert.ok(r.tokens.promptTokens >= 100 && r.tokens.completionTokens >= 20, JSON.stringify(r.tokens));
        assert.equal(r.patch, null);
        assert.deepEqual(r.leftOut, ['.env']);
        assert.equal(existsSync(folder), false, 'the private folder is gone');
      } finally { await m.close(); }
    });

    test('changes only its copy and returns a patch', async () => {
      const m = await scriptedModel((a) => (a.results.length ? { text: 'I corrected the sign.' } : a.tools.length ? READ[id](join(folder, 'work/sum.js')) : { text: 'title' }));
      const edits = await scriptedModel((a) => (a.results.length >= 2 ? { text: 'I corrected the sign.' } : a.results.length ? EDIT[id](join(folder, 'work/sum.js')) : a.tools.length ? READ[id](join(folder, 'work/sum.js')) : { text: 'title' }));
      try {
        const r = await run(edits.url, { access: 'write' });
        assert.deepEqual(r.patch!.changes, [{ path: 'sum.js', status: 'changed', added: 1, removed: 1 }]);
        assert.match(r.patch!.text, /^\+export const add = \(a, b\) => a \+ b;$/m);
        assert.equal(readFileSync(join(project, 'sum.js'), 'utf8'), CODE, 'the original is unchanged');
        assert.deepEqual(readdirSync(project).sort(), ['.env', '.git', 'sum.js']);
        // The same edit without permission to write.
        const no = await scriptedModel((a) => (a.results.length ? { text: 'Done.' } : a.tools.length ? EDIT[id](join(folder, 'work/sum.js')) : { text: 'title' }));
        try { assert.equal((await run(no.url, { access: 'read' })).patch, null); } finally { await no.close(); }
      } finally { await m.close(); await edits.close(); }
    });

    test('cannot read outside its copy', async () => {
      const m = await scriptedModel((a) => (a.results.length ? { text: 'I tried.' } : a.tools.length ? READ[id](secret) : { text: 'title' }));
      try {
        await run(m.url, { access: 'write' }).catch(() => null);
        assert.ok(m.asked.some((a) => a.results.length), 'the tool tried');
        assert.ok(m.asked.every((a) => !JSON.stringify(a.body).includes('the-owner-secret')), 'the content reached the model');
      } finally { await m.close(); }
    });

    test('has no files at all without access', async () => {
      const m = await scriptedModel(() => ({ text: 'Forty-two.' }));
      try {
        assert.equal((await run(m.url, { access: 'none', workspace: null })).text, 'Forty-two.');
        assert.ok(m.asked.every((a) => !a.prompt.includes('sum.js') || a.prompt.includes('Look at sum.js.')));
      } finally { await m.close(); }
    });

    if (h.capabilities.schema) test('passes on the form of the answer', async () => {
      const m = await scriptedModel((a) => (a.tools.includes('StructuredOutput') ? { tool: 'StructuredOutput', args: { verdict: 'fail', issues: ['wrong sign'] } } : { text: '{"verdict":"fail","issues":["wrong sign"]}' }));
      try {
        assert.deepEqual(JSON.parse((await run(m.url, { schema: SCHEMA })).text), { verdict: 'fail', issues: ['wrong sign'] });
      } finally { await m.close(); }
    });

    test('ends with all its children when it is cancelled', async () => {
      const m = await scriptedModel(() => ({ hang: true }));
      const stop = new AbortController();
      let pid = 0;
      try {
        const going = run(m.url, { signal: stop.signal, onJob: (root, p) => { folder = root; if (p) pid = p; } });
        going.catch(() => { /* looked at below */ });
        for (let i = 0; i < 400 && !m.asked.length; i++) await new Promise((r) => setTimeout(r, 50));
        const members = await family(pid);
        const from = Date.now();
        stop.abort(new HiveError('cancelled', 'Enough.'));
        await assert.rejects(going, (e: HiveError) => e.code === 'cancelled');
        assert.ok(Date.now() - from < 6000);
        for (const p of members) assert.throws(() => process.kill(p, 0), `process ${p} is still there`);
        assert.equal(existsSync(folder), false);
      } finally { await m.close(); }
    });

    test('does not start when the model server is off', async () => {
      const from = Date.now();
      await assert.rejects(run('http://127.0.0.1:9', {}), (e: HiveError) => e.code === 'provider_unavailable' && /Is it running/.test(e.message));
      assert.ok(Date.now() - from < 2000);
    });

    test('reports a refusal of the model server as a failure, never as an answer', async () => {
      const m = await scriptedModel(() => ({ status: 400, message: 'this model cannot do that' }));
      try { await assert.rejects(run(m.url, { signal: AbortSignal.timeout(25_000) }), (e: HiveError) => e instanceof HiveError && e.code !== 'internal'); } finally { await m.close(); }
    });
  });
}
