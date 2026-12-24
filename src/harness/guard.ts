import { existsSync } from 'node:fs';
import { homedir, platform, tmpdir } from 'node:os';
import { realpathSync } from 'node:fs';

export const GUARD = '/usr/bin/sandbox-exec';
export const guardAvailable = (): boolean => platform() === 'darwin' && existsSync(GUARD);

export interface Fence {
  /** Folders where the program may write. */
  write: string[];
  /** Folders inside the home folder that it may read. */
  read: string[];
  /** `local`: only programs on this computer. `none`: nothing at all. */
  network: 'any' | 'local' | 'none';
}

const real = (path: string): string => { try { return realpathSync.native(path); } catch { return path; } };
const quote = (path: string): string => {
  if (/[\0-\x1f]/.test(path)) throw new Error('A path has control characters.');
  return `"${path.replace(/["\\]/g, (c) => `\\${c}`)}"`;
};
/** A path that ends in "*" stands for a file and its neighbours with the same beginning, such as a lock file. */
const filter = (path: string): string => (path.endsWith('*') ? `(prefix ${quote(path.slice(0, -1))})` : `(subpath ${quote(real(path))})`);

/**
 * A rule set for the macOS sandbox. The program can start and read the system, but not the home folder, other disks or
 * the temporary files of other programs, and it can write only where it must. Later rules win.
 *
 * This is one layer. It does not stop a program from talking to other programs of the same user through the system.
 */
export function profile(fence: Fence): string {
  const home = real(homedir());
  const hidden = [home, '/Volumes', '/private/tmp', real(tmpdir())];
  return [
    '(version 1)', '(allow default)',
    '(deny file-write*)', '(allow file-write* (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper") (regex #"^/dev/fd/"))',
    `(deny file-read* ${hidden.map(filter).join(' ')})`,
    // Programs look up the folders above a file. That shows names and sizes, not contents.
    `(allow file-read-metadata ${hidden.map(filter).join(' ')})`,
    ...(fence.read.length ? [`(allow file-read* ${fence.read.map(filter).join(' ')})`] : []),
    ...(fence.write.length ? [`(allow file-read* file-write* ${fence.write.map(filter).join(' ')})`] : []),
    ...(fence.network === 'any' ? [] : ['(deny network*)']),
    ...(fence.network === 'local' ? ['(allow network* (local ip "localhost:*"))', '(allow network* (remote ip "localhost:*"))', '(allow network* (remote unix-socket))', '(allow network* (local unix-socket))'] : []),
  ].join('\n');
}
