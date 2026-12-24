import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';
import type { HarnessId, HarnessStatus } from '../shared/contracts.ts';
import { HiveError } from '../server/errors.ts';
import { claude } from './claude.ts';
import { codex } from './codex.ts';
import { guardAvailable } from './guard.ts';
import { opencode } from './opencode.ts';
import { pi } from './pi.ts';
import { cleanEnv, runProgram } from './process.ts';
import type { Harness } from './types.ts';

/** Every coding tool that HIVE knows. To add one, write an adapter and list it here. */
export const HARNESSES: Record<HarnessId, Harness> = { claude, codex, pi, opencode };

const PLACES = ['/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local/bin')];
const isProgram = (path: string): boolean => { try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; } };

/** Finds a program by name, or checks the path that the owner entered. The file must have the expected name. */
export function findProgram(command: string, given = ''): string | null {
  if (given) {
    if (!isAbsolute(given) || basename(given) !== command) throw new HiveError('invalid_input', `Enter the full path of the program, ending in "/${command}".`);
    return isProgram(given) ? given : null;
  }
  for (const dir of [...(process.env.PATH ?? '').split(delimiter), ...PLACES]) if (isAbsolute(dir) && isProgram(join(dir, command))) return join(dir, command);
  return null;
}

/** Folders that a program needs to start: its own, and the Node.js that runs HIVE. Never the home folder itself. */
export function programFolders(path: string): string[] {
  const home = realpathSync.native(homedir());
  const folder = (file: string): string => {
    const at = file.indexOf('/node_modules/');
    if (at > 0) return file.slice(0, at + '/node_modules'.length);
    const parent = dirname(dirname(file));
    // For a file such as ~/.local/bin/tool, two levels up would show far too much.
    return parent === '/' || parent === home || dirname(parent) === home || home.startsWith(parent) ? dirname(file) : parent;
  };
  return [...new Set([dirname(path), folder(realpathSync.native(path)), folder(realpathSync.native(process.execPath)), dirname(process.execPath)])];
}

export const searchPath = (path: string): string => [...new Set([dirname(path), dirname(process.execPath), ...(process.env.PATH ?? '').split(delimiter).filter(isAbsolute), '/usr/bin', '/bin'])].join(delimiter);

async function ask(path: string, args: string[]): Promise<{ out: string; code: number | null }> {
  const r = await runProgram({ file: path, args, cwd: '/', env: { ...cleanEnv({ PATH: searchPath(path) }, true) }, signal: AbortSignal.timeout(10_000), maxOutput: 1_000_000 });
  return { out: `${r.stdout}\n${r.stderr}`.trim(), code: r.code };
}

/** Looks at one tool: is it there, which version, is it signed in. Never makes a model call. */
export async function inspect(id: HarnessId, given = ''): Promise<HarnessStatus> {
  const h = HARNESSES[id];
  const status: HarnessStatus = { id, installed: false, path: null, version: null, login: null, problem: null, checkedAt: Date.now() };
  try {
    status.path = findProgram(h.command, given);
    if (!status.path) return { ...status, problem: given ? 'There is no program at this path.' : `"${h.command}" was not found on this computer.` };
    status.installed = true;
    // Only these two harmless questions. Some tools start a server that stays when they are asked anything else.
    const v = await ask(status.path, ['--version']);
    status.version = /\d+\.\d+(\.\d+)?[^\s]*/.exec(v.out)?.[0]?.slice(0, 40) ?? null;
    if (v.code !== 0 || !status.version) return { ...status, problem: 'The program did not tell its version.' };
    if (id === 'opencode' && !/^[2-9]/.test(status.version)) status.problem = `HIVE needs OpenCode 2. This is version ${status.version}.`;
    if (h.confinement === 'guard' && !guardAvailable()) status.problem = `${h.label} has no limits of its own, and the sandbox that HIVE uses for it exists only on macOS.`;
    if (h.login) { const l = await ask(status.path, h.login.args); status.login = h.login.read(l.out, l.code); }
  } catch (error) { status.problem = error instanceof HiveError ? error.message : 'The program could not be checked.'; }
  return status;
}
