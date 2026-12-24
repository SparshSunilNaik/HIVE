import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { HiveError } from '../server/errors.ts';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'vendor', 'coverage', '__pycache__', 'venv', 'Pods', 'DerivedData']);
export const SECRET_NAME = /^(\.env.*|.*\.(env|pem|key|p12|pfx|keystore|jks|kdbx|ppk)|id_(rsa|dsa|ecdsa|ed25519).*|access-key|\.?(git-)?credentials.*|secrets?(\..*)?|.*(client[-_]?secret|service[-_]?account).*\.json|.*\.tfstate.*|.*\.tfvars(\.json)?|[._]netrc|\.(npmrc|pypirc|htpasswd|pgpass|my\.cnf|dockercfg))$/i;
/** Folders in which programs keep keys and logins. */
export const SECRET_DIRS = new Set(['.ssh', '.gnupg', '.aws', '.azure', '.gcloud', '.kube', '.docker']);
const MAX_FILES = 20_000;
const MAX_FILE_BYTES = 1_000_000;

/** Checks a folder that the owner typed in. Returns its real path. */
export function checkWorkspace(path: string, dataDir: string): string {
  if (!path.startsWith('/')) throw new HiveError('invalid_input', 'Enter the full path of the folder, starting with "/".');
  let real: string;
  // The native call also returns the true upper and lower case, which matters on macOS.
  try { real = realpathSync.native(path); } catch { throw new HiveError('invalid_input', 'This folder does not exist.'); }
  if (!statSync(real).isDirectory()) throw new HiveError('invalid_input', 'This is a file, not a folder.');
  const home = realpathSync.native(homedir());
  const inside = (parent: string) => real === parent || real.startsWith(parent + sep);
  if (home === real || home.startsWith(real === '/' ? '/' : real + sep)) throw new HiveError('forbidden', 'Choose one project folder, not your whole home folder or disk.');
  if (relative(home, real).split(sep).some((part) => part.startsWith('.') && part !== '..') || inside(join(home, 'Library'))) {
    throw new HiveError('forbidden', 'Hidden folders and Library hold private settings. HIVE does not read them.');
  }
  let data = dataDir;
  try { data = realpathSync.native(dataDir); } catch { /* not created yet */ }
  if (inside(data)) throw new HiveError('forbidden', "This folder holds HIVE's own data.");
  return real;
}

export interface FileEntry { path: string; top: string }

/** Lists regular files. Never follows links, and skips hidden, generated and secret-looking files. */
export function listFiles(root: string): { files: FileEntry[]; skipped: number; truncated: boolean } {
  const files: FileEntry[] = [];
  let skipped = 0;
  const stack = [''];
  while (stack.length) {
    const dir = stack.pop()!;
    let entries;
    try { entries = readdirSync(join(root, dir), { withFileTypes: true }); } catch { skipped++; continue; }
    // The data of a HIVE, such as its key and all missions, wherever it lies.
    if (entries.some((e) => e.name === 'access-key') && entries.some((e) => e.name === 'hive.db')) { skipped++; continue; }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) { skipped++; continue; }
      if (entry.isDirectory()) { if (SKIP_DIRS.has(entry.name)) skipped++; else stack.push(path); continue; }
      if (!entry.isFile() || SECRET_NAME.test(entry.name)) { skipped++; continue; }
      if (files.length >= MAX_FILES) return { files, skipped, truncated: true };
      files.push({ path, top: path.includes('/') ? path.split('/')[0]! : '(top level)' });
    }
  }
  return { files, skipped, truncated: false };
}

/** Reads one file inside the root, or returns null when it is binary, too large or unreadable. */
export function readInside(root: string, path: string): string | null {
  if (path.includes('\0') || path.startsWith('/') || path.split('/').includes('..')) throw new HiveError('forbidden', 'A path left the authorised folder.');
  let fd: number;
  try {
    const real = realpathSync(join(root, path));
    if (real !== root && !real.startsWith(root + sep)) throw new HiveError('forbidden', 'A path left the authorised folder.');
    fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (error instanceof HiveError) throw error;
    return null;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;
    const data = readFileSync(fd);
    return data.subarray(0, 8000).includes(0) ? null : data.toString('utf8');
  } finally {
    closeSync(fd);
  }
}
