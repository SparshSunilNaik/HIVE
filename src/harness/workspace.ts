import { execFile } from 'node:child_process';
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, normalize, resolve as absolute, sep } from 'node:path';
import { HiveError, redact } from '../server/errors.ts';
import { GUARD, guardAvailable, profile } from './guard.ts';
import { findProgram, programFolders } from './registry.ts';
import { SECRET_DIRS, SECRET_NAME, listFiles } from '../tools/files.ts';

const PREFIX = 'hive-job-';
const MAX_FILES = 20_000;
const MAX_FILE = 20_000_000;
const MAX_TOTAL = 400_000_000;
const MAX_PATCH = 900_000;
/** Settings that coding tools read from a project. They could start programs, so they are neither copied nor accepted in a patch. */
const TOOL_FILES = ['.claude', '.codex', '.pi', '.opencode', 'opencode.json', 'opencode.jsonc', '.mcp.json', '.agents'];

/** The folders of one run: the copy, temporary files, settings for the tool, state of the tool, and the history HIVE uses for comparing. */
export interface JobDir { root: string; cwd: string; tmp: string; config: string; state: string; git: string }
export interface Copied { files: number; bytes: number; leftOut: string[]; leftOutCount: number }
export interface Change { path: string; status: 'added' | 'changed' | 'deleted' | 'renamed'; added: number; removed: number }
/** `ignored`: new files that are not in the patch, because the project tells Git to ignore them. */
export interface Patch { text: string; changes: Change[]; ignored: string[] }

/** Private to the user, and outside the data of HIVE, which holds the access key. */
export function openJob(): JobDir {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), PREFIX)));
  const dir: JobDir = { root, cwd: join(root, 'work'), tmp: join(root, 'tmp'), config: join(root, 'config'), state: join(root, 'state'), git: join(root, 'history') };
  for (const d of [dir.cwd, dir.tmp, dir.config, dir.state]) mkdirSync(d, { mode: 0o700 });
  // Node.js looks for this file in every folder above a program. Here the search ends, before it meets the sandbox.
  writeFileSync(join(root, 'package.json'), '{}\n');
  return dir;
}
/** Whether openJob could have made this path. Nothing else is ever deleted. */
export const isJobFolder = (path: string): boolean => path === normalize(path) && !path.endsWith(sep) && dirname(path) === realpathSync.native(tmpdir()) && /^hive-job-[A-Za-z0-9]{6}$/.test(basename(path));

export function closeJob(root: string): void {
  if (!isJobFolder(root)) throw new HiveError('internal', 'This is not a job folder.');
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}

/**
 * Git with fixed settings: nothing from the owner's configuration, no hooks, no helpers, no filters, and no way to fetch
 * anything. It always gets a history folder that HIVE made. The configuration of a project can start programs in more
 * ways than one can switch off, so Git never gets to see it. And should there be one more trick, the macOS sandbox stands
 * around Git as well: it reads what it must, writes only in the private folder, and has no network.
 */
export function git(args: string[], o: { cwd: string; dir: { git: string; cwd: string }; index?: string; read?: string[]; input?: string; signal?: AbortSignal }): Promise<string> {
  const env: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: '/var/empty', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none', LC_ALL: 'C', GIT_DIR: o.dir.git, GIT_WORK_TREE: o.dir.cwd, ...(o.index ? { GIT_INDEX_FILE: o.index } : {}) };
  return new Promise((resolve, reject) => {
    const program = findProgram('git');
    if (!program) return reject(new HiveError('provider_unavailable', 'Git is not installed. HIVE needs it to compare changes.'));
    const job = dirname(o.dir.git);
    const fence = guardAvailable() ? [GUARD, '-p', profile({ read: [...programFolders(program), ...(o.read ?? [])], write: [job], network: 'none' })] : [];
    const [file, ...before] = [...fence, program];
    const child = execFile(file!, [...before, '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', '-c', 'core.quotepath=false', '-c', 'core.symlinks=true', '-c', 'diff.external=', ...args],
      { cwd: o.cwd, env, maxBuffer: 64_000_000, timeout: 60_000, ...(o.signal ? { signal: o.signal } : {}) }, (error, out, err) => {
        if (!error) return resolve(out);
        reject(new HiveError('internal', `Git reported: ${redact(err || error.message).trim().slice(0, 300)}`));
      });
    child.stdin?.on('error', () => { /* git may stop reading early */ });
    child.stdin?.end(o.input ?? '');
  });
}

/** Finds the repository of a folder by looking for ".git", without Git. */
function repository(source: string): { top: string; git: string } | null {
  for (let top = source; ; top = dirname(top)) {
    const at = join(top, '.git');
    const stat = lstatSync(at, { throwIfNoEntry: false });
    if (stat?.isDirectory() && existsSync(join(at, 'HEAD'))) return { top, git: at };
    // In a second working tree or a submodule this is a file with the way to the real folder.
    const link = stat?.isFile() && stat.size < 5000 ? /^gitdir: (.+?)\s*$/.exec(readFileSync(at, 'utf8'))?.[1] : null;
    if (link) return { top, git: absolute(top, link) };
    if (top === dirname(top)) return null;
  }
}

/** Names the files that belong to a project: what Git would track, or every ordinary file when there is no repository. */
async function projectFiles(source: string): Promise<string[]> {
  const repo = repository(source);
  if (!repo) return listFiles(source).files.map((f) => f.path);
  const scratch = openJob();
  try {
    const dir = { git: scratch.git, cwd: repo.top };
    await git(['init', '-q', '--template='], { cwd: scratch.cwd, dir: { git: scratch.git, cwd: scratch.cwd } });
    const shared = join(repo.git, 'commondir');
    const rules = join(existsSync(shared) ? absolute(repo.git, readFileSync(shared, 'utf8').trim()) : repo.git, 'info/exclude');
    const list = (index?: string) => git(['ls-files', '-coz', '--exclude-standard', ...(existsSync(rules) ? [`--exclude-from=${rules}`] : [])], { cwd: source, dir, read: [repo.top, repo.git, dirname(dirname(rules))], ...(index ? { index } : {}) });
    // The index names files that are tracked although a rule ignores them. An index that needs more than itself is left aside.
    const index = join(repo.git, 'index');
    const out = existsSync(index) ? await list(index).catch(() => list()) : await list();
    return [...new Set(out.split('\0').filter(Boolean))];
  } finally { closeJob(scratch.root); }
}

/** Copies a project without links, secrets, tool settings and very large files. The original is only read. */
export async function copyProject(source: string, target: string): Promise<Copied> {
  const out: Copied = { files: 0, bytes: 0, leftOut: [], leftOutCount: 0 };
  const skip = (path: string) => { out.leftOutCount++; if (out.leftOut.length < 30) out.leftOut.push(path); };
  const folders = new Map<string, boolean>([['.', true]]);
  /** A folder counts only when it is a real folder inside the project, all the way up. */
  const sound = (dir: string): boolean => {
    let known = folders.get(dir);
    if (known === undefined) {
      const stat = lstatSync(join(source, dir), { throwIfNoEntry: false });
      known = !!stat?.isDirectory() && sound(dirname(dir)) && !(existsSync(join(source, dir, 'access-key')) && existsSync(join(source, dir, 'hive.db')));
      folders.set(dir, known);
      if (known) mkdirSync(join(target, dir), { recursive: true });
    }
    return known;
  };
  for (const path of await projectFiles(source)) {
    const parts = path.split('/');
    if (path.startsWith('/') || parts.some((p) => p === '..' || p === '.git' || p === '')) { skip(path); continue; }
    if (parts.some((p) => TOOL_FILES.includes(p)) || parts.some((p) => SECRET_DIRS.has(p)) || SECRET_NAME.test(parts.at(-1)!)) { skip(path); continue; }
    const from = join(source, path);
    const stat = lstatSync(from, { throwIfNoEntry: false });
    if (!stat) continue;
    if (!stat.isFile() || stat.size > MAX_FILE || !sound(dirname(path))) { skip(path); continue; }
    if (++out.files > MAX_FILES || (out.bytes += stat.size) > MAX_TOTAL) throw new HiveError('limit_exceeded', `This folder is too large to copy for each task. HIVE copies at most ${MAX_FILES.toLocaleString('en-US')} files and ${MAX_TOTAL / 1e6} MB. Choose a smaller folder.`);
    // On macOS this makes a clone, which takes no time and no space until a file changes.
    copyFileSync(from, join(target, path), constants.COPYFILE_FICLONE);
  }
  if (!out.files) throw new HiveError('invalid_input', 'HIVE found no files in this folder that it may copy.');
  return out;
}

/** Files are compared byte by byte, whatever the project says about them. */
const PLAIN = '* -text -filter -ident -working-tree-encoding -export-subst -merge';

/** Remembers the state of the copy. The history lies outside the copy, so a tool can neither read nor change it. */
export async function remember(dir: JobDir): Promise<void> {
  await git(['init', '-q', '--template='], { cwd: dir.cwd, dir });
  mkdirSync(join(dir.git, 'info'), { recursive: true });
  writeFileSync(join(dir.git, 'info/exclude'), `${[...TOOL_FILES, 'node_modules'].join('\n')}\n`);
  writeFileSync(join(dir.git, 'info/attributes'), `${PLAIN} !diff\n`);
  await git(['add', '-A', '-f', '.'], { cwd: dir.cwd, dir });
  await git(['-c', 'user.name=HIVE', '-c', 'user.email=hive@localhost', 'commit', '-q', '--allow-empty', '--no-gpg-sign', '-m', 'start'], { cwd: dir.cwd, dir });
}

/** Files that HIVE put into the copy. A project may tell Git to track such names, so they are left out by name. */
const OURS = [...TOOL_FILES, 'node_modules'];
const NOT_OURS = OURS.flatMap((n) => [`:(exclude,glob)**/${n}`, `:(exclude,glob)**/${n}/**`]);

/** A repository inside the copy has its own configuration, which could start programs. */
function innerRepository(root: string, dir = ''): string | null {
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (e.name.toLowerCase() === '.git') return dir || '.';
    if (!e.isDirectory() || OURS.includes(e.name)) continue;
    const found = innerRepository(root, join(dir, e.name));
    if (found) return found;
  }
  return null;
}

/** Describes what a tool changed in the copy. Refuses changes that a patch should never carry. */
export async function takePatch(dir: JobDir): Promise<Patch> {
  const inner = innerRepository(dir.cwd);
  if (inner) throw new HiveError('forbidden', `The change adds a link or another repository (${inner}). HIVE does not accept that.`);
  await git(['add', '-A', '--', '.', ...NOT_OURS], { cwd: dir.cwd, dir });
  const ignored = (await git(['ls-files', '-oiz', '--directory', '--exclude-standard'], { cwd: dir.cwd, dir })).split('\0').filter((p) => p && !p.split('/').some((part) => OURS.includes(part)));
  const raw = (await git(['diff', '--cached', '--raw', '-z', '--no-renames', 'HEAD'], { cwd: dir.cwd, dir })).split('\0');
  const changes: Change[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [, mode = '', , , status = ''] = raw[i]!.slice(1).split(' ').length === 5 ? raw[i]!.slice(1).split(' ') : [];
    const path = raw[i + 1]!;
    if (mode === '120000' || mode === '160000') throw new HiveError('forbidden', `The change adds a link or another repository (${path}). HIVE does not accept that.`);
    changes.push({ path, status: status === 'A' ? 'added' : status === 'D' ? 'deleted' : 'changed', added: 0, removed: 0 });
  }
  for (const line of (await git(['diff', '--cached', '--numstat', '-z', '--no-renames', 'HEAD'], { cwd: dir.cwd, dir })).split('\0')) {
    const [added, removed, path] = line.split('\t');
    const c = path && changes.find((x) => x.path === path);
    if (c) { c.added = Number(added) || 0; c.removed = Number(removed) || 0; }
  }
  const diff = () => git(['diff', '--cached', '--binary', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', 'HEAD'], { cwd: dir.cwd, dir });
  let text = await diff();
  if (text.includes('\ufffd')) {
    // Text in an old encoding would be damaged on its way through HIVE. As binary data it stays exact.
    writeFileSync(join(dir.git, 'info/attributes'), `${PLAIN} -diff\n`);
    text = await diff();
    writeFileSync(join(dir.git, 'info/attributes'), `${PLAIN} !diff\n`);
  }
  if (Buffer.byteLength(text) > MAX_PATCH) throw new HiveError('limit_exceeded', 'The change is larger than 900 KB. Ask for a smaller one.');
  return { text, changes, ignored: ignored.slice(0, 30) };
}

/** Applies a patch to the copy, completely or not at all. */
export async function applyPatch(dir: JobDir, patch: string): Promise<void> {
  try { await git(['apply', '--index', '--whitespace=nowarn', '--binary', '-'], { cwd: dir.cwd, dir, input: patch }); } catch (error) {
    const why = (error as Error).message.replace(/^Git reported: /, '');
    throw new HiveError('conflict', `The change does not fit the project as it is now. ${why}`);
  }
}

/** Makes installed packages of the original visible in the copy. Read only: the sandbox forbids writing there. */
export function linkPackages(source: string, dir: JobDir): string | null {
  const from = join(source, 'node_modules');
  if (!lstatSync(from, { throwIfNoEntry: false })?.isDirectory() || existsSync(join(dir.cwd, 'node_modules'))) return null;
  symlinkSync(from, join(dir.cwd, 'node_modules'));
  return from;
}

/** Splits a command into its words. Quotes group words. Nothing is expanded and no shell is involved. */
export function words(command: string): string[] {
  const out: string[] = [];
  let word: string | null = null;
  let quote = '';
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote) { if (c === quote) quote = ''; else if (c === '\\' && quote === '"' && /["\\]/.test(command[i + 1] ?? '')) word += command[++i]!; else word += c; } else if (c === '"' || c === "'") { quote = c; word ??= ''; } else if (/\s/.test(c)) { if (word !== null) out.push(word); word = null; } else if (/[|&;<>`$()]/.test(c)) throw new HiveError('invalid_input', `The command has a "${c}". HIVE starts one program with its arguments and has no shell. Put more than that into a script of your project.`); else word = (word ?? '') + c;
  }
  if (quote) throw new HiveError('invalid_input', 'A quotation mark in the command is not closed.');
  if (word !== null) out.push(word);
  if (!out.length) throw new HiveError('invalid_input', 'The command is empty.');
  return out;
}
export const isInside = (parent: string, path: string): boolean => path === parent || path.startsWith(parent + sep);
