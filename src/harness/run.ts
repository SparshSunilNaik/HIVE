import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { HarnessSettings } from '../shared/contracts.ts';
import { abortReason } from '../providers/http.ts';
import { HiveError, redact, type TokenUse } from '../server/errors.ts';
import { GUARD, guardAvailable, profile } from './guard.ts';
import { cleanEnv, runProgram } from './process.ts';
import { findProgram, programFolders, searchPath } from './registry.ts';
import type { Access, Harness, HarnessEvent, Job } from './types.ts';
import { applyPatch, closeJob, copyProject, isInside, linkPackages, openJob, remember, takePatch, type Patch } from './workspace.ts';

export interface HarnessOrder {
  harness: Harness;
  settings: HarnessSettings;
  access: Access;
  prompt: string;
  schema: Record<string, unknown> | null;
  /** The owner's folder. It is copied, never opened for writing. */
  workspace: string | null;
  /** Changes of earlier tasks that this one builds on. */
  patches: string[];
  local: Job['local'];
  signal: AbortSignal;
  /** Mission and depth. A HIVE client inside the tool passes it on, so that HIVE knows who asks. */
  lineage?: string;
  /** The job folder and, once it runs, the process. HIVE stores both to clean up after a crash. */
  onJob?: (root: string, pid: number | null) => void;
  onSign?: (chars: number, tool: { name: string; detail: string } | null) => void;
}
export interface HarnessAnswer { text: string; patch: Patch | null; model: string | null; tokens: TokenUse; toolUses: number; ms: number;
  /** Time that HIVE needed before the tool started: copying the project and preparing the settings. */
  startedMs: number;
  leftOut: string[] }

const MAX_OUTPUT = 60_000_000;

/** Coding tools try a dead model server again and again for minutes. HIVE looks first. */
async function answers(url: string, signal: AbortSignal): Promise<void> {
  try { await (await fetch(`${url}/v1/models`, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) })).body?.cancel(); } catch {
    if (signal.aborted) throw abortReason(signal);
    throw new HiveError('provider_unavailable', `No answer from the model server at ${new URL(url).host}. Is it running?`);
  }
}

/** Runs an external coding tool once, in a private copy, and brings back its answer and its changes. */
export async function runHarness(o: HarnessOrder): Promise<HarnessAnswer> {
  const { harness: h, signal } = o;
  const found = findProgram(h.command, o.settings.path);
  const program = found && h.direct ? realpathSync.native(found) : found;
  if (!program) throw new HiveError('forbidden', `${h.label} is not installed any more, or its path has changed. Look at Settings.`);
  if (h.confinement === 'guard' && !guardAvailable()) throw new HiveError('forbidden', `${h.label} can run only inside the macOS sandbox, which this computer does not have.`);
  if (o.local) await answers(o.local.url, signal);
  const dir = openJob();
  const from = Date.now();
  try {
    o.onJob?.(dir.root, null);
    let leftOut: string[] = [];
    if (o.access !== 'none') {
      if (!o.workspace) throw new HiveError('invalid_plan', 'This task needs a folder.');
      leftOut = (await copyProject(o.workspace, dir.cwd)).leftOut;
      await remember(dir);
      for (const p of o.patches) await applyPatch(dir, p);
      if (o.patches.length) await remember(dir);
    }
    const programs = programFolders(program);
    const launch = h.prepare({ prompt: o.prompt, access: o.access, cwd: dir.cwd, tmp: dir.tmp, state: dir.state, config: dir.config, model: o.settings.model || null, local: o.local, schema: h.capabilities.schema ? o.schema : null, program: programs, home: homedir() });
    for (const f of launch.files ?? []) {
      if (![dir.config, dir.state, dir.cwd].some((d) => isInside(d, f.path))) throw new HiveError('internal', 'An adapter tried to write outside its job.');
      mkdirSync(dirname(f.path), { recursive: true });
      writeFileSync(f.path, f.text, { mode: 0o600 });
    }
    // Without a guard, the tool's own sandbox does the work. See the adapter for what was tested.
    const guard = h.guarded && guardAvailable();
    const fence = { read: [...programs, dir.config, dir.cwd, join(dir.root, 'package.json'), ...(launch.own?.read ?? [])], write: [dir.tmp, dir.state, ...(o.access === 'write' ? [dir.cwd] : []), ...(launch.own?.write ?? [])], network: o.local ? 'local' as const : 'any' as const };
    const env = cleanEnv({ PATH: searchPath(program), TMPDIR: `${dir.tmp}/`, ...(o.lineage ? { HIVE_LINEAGE: o.lineage } : {}), ...launch.env }, !o.local);
    const startedMs = Date.now() - from;

    const reader = h.reader();
    let final: string | null = null;
    let error: Extract<HarnessEvent, { kind: 'error' }> | null = null;
    let model: string | null = o.local?.model ?? o.settings.model ?? null;
    let tokens: TokenUse = { promptTokens: 0, completionTokens: 0 };
    let chars = 0;
    let toolUses = 0;
    let noise = '';
    const take = (events: HarnessEvent[]) => {
      for (const e of events) {
        if (e.kind === 'text') chars += e.chars;
        else if (e.kind === 'tool') toolUses++;
        else if (e.kind === 'usage') tokens = { promptTokens: e.prompt, completionTokens: e.completion };
        else if (e.kind === 'model') model = e.name;
        else if (e.kind === 'final') final = e.text;
        else error = e;
        if (e.kind === 'text' || e.kind === 'tool') o.onSign?.(chars, e.kind === 'tool' ? { name: e.name.slice(0, 40), detail: redact(e.detail.replaceAll(`${dir.cwd}/`, '').slice(0, 400)).slice(0, 200) } : null);
      }
    };
    let ended;
    try {
      ended = await runProgram({
        ...(guard ? { file: GUARD, args: ['-p', profile(fence), program, ...launch.args] } : { file: program, args: launch.args }),
        cwd: dir.cwd, env, stdin: launch.stdin, signal, maxOutput: MAX_OUTPUT, onStart: (pid) => o.onJob?.(dir.root, pid),
        onLine: (text) => {
          let value: unknown;
          try { value = JSON.parse(text); } catch { noise = `${noise}${text}\n`.slice(-2000); return; }
          o.onSign?.(chars, null);
          if (value && typeof value === 'object') take(reader.line(value));
        },
      });
    } catch (e) { throw e instanceof HiveError ? new HiveError(e.code, e.message, tokens) : e; }
    if (ended.code === 0) take(reader.end?.() ?? []);
    const failed = error as Extract<HarnessEvent, { kind: 'error' }> | null;
    if (failed) throw new HiveError(failed.code, redact(failed.message), tokens);
    if (ended.code !== 0) throw new HiveError('worker_crashed', `${h.label} ended with code ${ended.code ?? 'unknown'}. ${redact((ended.stderr.trim() || noise.trim()).split('\n').slice(-4).join(' ').slice(0, 400))}`.trim(), tokens);
    if (final === null) throw new HiveError('invalid_output', `${h.label} ended without an answer.`, tokens);
    return { text: final, patch: o.access === 'write' ? await takePatch(dir) : null, model, tokens, toolUses, ms: Date.now() - from, startedMs, leftOut };
  } finally { closeJob(dir.root); }
}

export interface Trial { applies: boolean; passed: boolean | null; detail: string; output: string }

/** The programs that a test command may name: something in the project, or something on the search path. */
export function findCommand(words: string[], workspace: string): string {
  const name = words[0]!;
  const path = searchPath(process.execPath);
  const found = name.includes('/') ? (name.startsWith('/') || name.split('/').includes('..') ? null : findProgram(name.split('/').at(-1)!, join(workspace, name))) : path.split(':').map((d) => { try { return findProgram(name, join(d, name)); } catch { return null; } }).find(Boolean) ?? null;
  if (!found) throw new HiveError('invalid_input', `HIVE cannot find the program "${name}". Use one that is installed, or a script inside the folder.`);
  return found;
}

/**
 * Applies a change to a fresh copy and runs the owner's command there. The copy holds code that a model wrote, so the
 * command runs without network, sees nothing of the home folder, and can write only in the copy.
 */
export async function tryPatch(o: { workspace: string; patch: string | null; command: string[] | null; signal: AbortSignal; onJob?: (root: string, pid: number | null) => void; onSign?: () => void }): Promise<Trial> {
  if (o.command && !guardAvailable()) throw new HiveError('forbidden', 'HIVE runs commands only inside the macOS sandbox, which this computer does not have.');
  const dir = openJob();
  try {
    o.onJob?.(dir.root, null);
    await copyProject(o.workspace, dir.cwd);
    await remember(dir);
    if (o.patch) {
      try { await applyPatch(dir, o.patch); } catch (error) {
        if (error instanceof HiveError && error.code === 'conflict') return { applies: false, passed: false, detail: error.message, output: '' };
        throw error;
      }
    }
    if (!o.command) return { applies: true, passed: null, detail: 'The change fits the project. No test command was given, so nothing shows that it works.', output: '' };
    const program = findCommand(o.command, dir.cwd);
    const packages = linkPackages(o.workspace, dir);
    const home = join(dir.tmp, 'home');
    mkdirSync(home);
    const fence = { read: [...programFolders(program), ...programFolders(process.execPath), join(dir.root, 'package.json'), ...(packages ? [packages] : [])], write: [dir.cwd, dir.tmp], network: 'none' as const };
    let output = '';
    const from = Date.now();
    const ended = await runProgram({
      file: GUARD, args: ['-p', profile(fence), program, ...o.command.slice(1)], cwd: dir.cwd, signal: o.signal, maxOutput: 20_000_000, onStart: (pid) => o.onJob?.(dir.root, pid),
      env: { ...cleanEnv({ PATH: searchPath(program), TMPDIR: `${dir.tmp}/`, HOME: home, CI: '1' }, false) },
      onLine: (line) => { output = `${output}${line}\n`.slice(-20_000); o.onSign?.(); },
    });
    const tail = redact(`${output}${ended.stderr}`.replaceAll(dir.cwd, '.').trim()).split('\n').slice(-60).join('\n').slice(-6000);
    const seconds = ((Date.now() - from) / 1000).toFixed(1);
    const passed = ended.code === 0;
    return { applies: true, passed, detail: `"${o.command.join(' ')}" ${passed ? 'passed' : `failed with code ${ended.code ?? 'unknown'}`} after ${seconds} s.`, output: tail };
  } finally { closeJob(dir.root); }
}
