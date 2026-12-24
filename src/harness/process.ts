import { execFile, spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { abortReason } from '../providers/http.ts';
import { HiveError, redact } from '../server/errors.ts';

export interface Run {
  file: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  stdin?: string;
  signal: AbortSignal;
  /** Bytes of output that are read at most. More than that ends the program. */
  maxOutput: number;
  onLine?: (line: string) => void;
  onStart?: (pid: number) => void;
}
export interface Ended { code: number | null; stdout: string; stderr: string; bytes: number }

const MAX_LINE = 8_000_000;
const KEEP = 200_000;

/** Runs in every environment. Keys of model services are never passed on: they could turn a plan into a bill. */
const PASS = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', '__CF_USER_TEXT_ENCODING'];
/** Where a tool keeps its own login, when the owner has moved that. */
const HOMES = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'PI_CODING_AGENT_DIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME'];

export function cleanEnv(extra: Record<string, string>, own: boolean, from: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = { TERM: 'dumb', NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0' };
  for (const key of own ? [...PASS, ...HOMES] : PASS) if (from[key]) env[key] = from[key]!;
  return { ...env, ...extra };
}

/** Process ids of a program and of everything it started, as far as the system still knows the relation. */
export function family(root: number): Promise<number[]> {
  return new Promise((resolve) => {
    execFile('ps', ['-axo', 'pid=,ppid=,pgid='], { maxBuffer: 8_000_000, timeout: 3000 }, (error, out) => {
      const rows = error ? [] : out.trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number) as [number, number, number]);
      const found = new Set<number>([root]);
      for (let grown = true; grown;) {
        grown = false;
        for (const [pid, parent, group] of rows) if (!found.has(pid) && (found.has(parent) || group === root)) { found.add(pid); grown = true; }
      }
      resolve([...found]);
    });
  });
}
const signal = (pid: number, name: NodeJS.Signals): void => { try { process.kill(pid, name); } catch { /* gone already */ } };

/** Ends a program and all its children: first politely, then for certain. */
export async function endFamily(root: number, patience = 2500): Promise<void> {
  const members = await family(root);
  for (const pid of members) signal(pid, 'SIGTERM');
  signal(-root, 'SIGTERM');
  const alive = () => members.filter((pid) => { try { process.kill(pid, 0); return true; } catch { return false; } });
  for (let waited = 0; waited < patience && alive().length; waited += 50) await new Promise((r) => setTimeout(r, 50));
  for (const pid of new Set([...alive(), ...(await family(root)).filter((p) => p !== root)])) signal(pid, 'SIGKILL');
  signal(-root, 'SIGKILL');
}

/** Start time of a process as the system reports it. Together with the id it names one process for certain. */
export const startedAt = (pid: number): Promise<string | null> => new Promise((resolve) => { execFile('ps', ['-p', String(pid), '-o', 'lstart='], { timeout: 3000 }, (error, out) => resolve(error ? null : out.trim() || null)); });

/**
 * Runs one program with a list of arguments. There is no shell, so no text can become a command.
 * When it returns or fails, the program and its children are gone.
 */
export function runProgram(run: Run): Promise<Ended> {
  return new Promise((resolve, reject) => {
    if (run.signal.aborted) return reject(abortReason(run.signal));
    let child;
    try { child = spawn(run.file, run.args, { cwd: run.cwd, env: run.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true, shell: false }); } catch (error) { return reject(new HiveError('provider_unavailable', `The program could not start: ${(error as Error).message}`)); }
    const pid = child.pid;
    const decoder = new StringDecoder('utf8');
    let rest = '';
    let stdout = '';
    let stderr = '';
    let bytes = 0;
    let failure: HiveError | null = null;
    let ending: Promise<void> | null = null;
    const end = (why: HiveError) => { failure ??= why; if (pid) ending ??= endFamily(pid); };
    const onAbort = () => end(abortReason(run.signal));
    run.signal.addEventListener('abort', onAbort, { once: true });
    const lines = (text: string) => {
      rest += text;
      // Only line feeds separate records. Other Unicode line ends may stand inside a text.
      for (let at = rest.indexOf('\n'); at >= 0 && !failure; at = rest.indexOf('\n')) {
        const line = rest.slice(0, at).trim();
        rest = rest.slice(at + 1);
        if (line) try { run.onLine!(line); } catch (error) { end(error instanceof HiveError ? error : new HiveError('internal', redact(String(error)))); }
      }
      if (rest.length > MAX_LINE) end(new HiveError('limit_exceeded', 'The program printed a line that is far too long.'));
    };
    child.stdout.on('data', (data: Buffer) => {
      bytes += data.length;
      if (bytes > run.maxOutput) return end(new HiveError('limit_exceeded', `The program printed more than ${Math.round(run.maxOutput / 1e6)} MB.`));
      const text = decoder.write(data);
      if (run.onLine) lines(text); else if (stdout.length < KEEP) stdout += text;
    });
    child.stderr.on('data', (data: Buffer) => { bytes += data.length; stderr = (stderr + data.toString('utf8')).slice(-8000); if (bytes > run.maxOutput) end(new HiveError('limit_exceeded', 'The program printed far too much.')); });
    child.stdin.on('error', () => { /* the program may end before it reads everything */ });
    child.on('error', (error: NodeJS.ErrnoException) => { failure ??= new HiveError('provider_unavailable', error.code === 'ENOENT' ? 'The program is not installed any more.' : `The program could not start: ${error.message}`); if (!pid) finish(null); });
    if (pid) run.onStart?.(pid);
    child.stdin.end(run.stdin ?? '');

    let done = false;
    const finish = (code: number | null) => {
      if (done) return;
      done = true;
      run.signal.removeEventListener('abort', onAbort);
      if (run.onLine && rest.trim() && !failure) lines('\n');
      // Children that outlived the program are ended too.
      const cleaned = ending ?? (pid ? family(pid).then((left) => (left.length > 1 ? endFamily(pid, 300) : undefined)) : Promise.resolve());
      void cleaned.then(() => (failure ? reject(failure) : resolve({ code, stdout, stderr, bytes })));
    };
    child.on('close', finish);
    // A child that keeps the pipes open would hold back "close" for ever.
    child.on('exit', (code) => setTimeout(() => { if (!done) { child.stdout.destroy(); child.stderr.destroy(); finish(code); } }, 1500));
  });
}
