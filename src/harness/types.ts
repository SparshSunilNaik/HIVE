import type { HarnessId } from '../shared/contracts.ts';

/** What a task may do with files. `none`: it sees no files. `write`: it may change a disposable copy, never the original. */
export type Access = 'none' | 'read' | 'write';

/** One run of an external coding tool. All paths are real paths inside a private folder that is deleted afterwards. */
export interface Job {
  prompt: string;
  access: Access;
  /** The disposable copy, or an empty folder when the access is `none`. */
  cwd: string;
  /** Temporary files of the tool. */
  tmp: string;
  /** Settings of the tool for this one run, when it uses a local model. Never holds a login. */
  state: string;
  /** Files that HIVE gives to the tool, such as an answer schema. The tool cannot change them. */
  config: string;
  /** A model name for the tool, or null for its own default. */
  model: string | null;
  /** The model server on this computer. Null when the tool uses the account that the owner set up in it. */
  local: { url: string; model: string; contextTokens: number } | null;
  /** JSON Schema of the final answer. */
  schema: Record<string, unknown> | null;
  /** Where the program is installed. */
  program: string[];
  home: string;
}

export interface Launch {
  args: string[];
  env: Record<string, string>;
  /** The prompt always travels here, so it never shows up in the process list. */
  stdin: string;
  /** Files to create first, below `config`, `state` or `cwd`. */
  files?: { path: string; text: string }[];
  /**
   * Own files of the tool in the home folder, such as its login. HIVE never opens them. Name single files and pure data.
   * Whatever the tool would run or obey the next time (settings, hooks, extensions, instructions) must not be in `write`.
   */
  own?: { read: string[]; write: string[] };
}

export type HarnessEvent =
  | { kind: 'text'; chars: number }
  | { kind: 'tool'; name: string; detail: string }
  | { kind: 'usage'; prompt: number; completion: number }
  | { kind: 'model'; name: string }
  | { kind: 'final'; text: string }
  | { kind: 'error'; code: 'provider_unavailable' | 'provider_error' | 'forbidden' | 'invalid_output'; message: string };

export interface Capabilities {
  streaming: boolean;
  /** The tool can force its answer into a JSON Schema. */
  schema: boolean;
  /** The tool reports how many tokens it used. */
  usage: boolean;
  edit: boolean;
  /** Can work with the local model server of HIVE. */
  localModel: boolean;
  /** Can use HIVE through MCP. */
  mcpClient: boolean;
}

/** Translates what a tool prints. Counts of tokens are totals so far, not differences. */
export interface Reader {
  /** Gets each line of JSON. */
  line(value: any): HarnessEvent[];
  /** The program has ended normally. For tools that print no closing line. */
  end?(): HarnessEvent[];
}

/**
 * Describes one external coding tool. Everything that HIVE must know about it is here: the scheduler, the process
 * runner and the page never name a tool. See docs/adapters.md.
 */
export interface Harness {
  id: HarnessId;
  label: string;
  /** Name of the program. HIVE starts only a file with this name. */
  command: string;
  homepage: string;
  license: string;
  install: string;
  capabilities: Capabilities;
  /**
   * Who keeps the tool inside its folder. `own`: the tool does, and HIVE has tested it. `guard`: only the macOS sandbox
   * that HIVE puts around it. Without that sandbox such a tool does not run.
   */
  confinement: 'own' | 'guard';
  /** Start the file behind a link, because the tool looks for its own parts next to it. */
  direct?: boolean;
  /** False when the tool uses the macOS sandbox itself. Two of them cannot be nested. */
  guarded: boolean;
  /** Arguments that report the login without a model call and without starting anything that stays. */
  login?: { args: string[]; read(out: string, code: number | null): string };
  limits: string[];
  prepare(job: Job): Launch;
  /** Makes a reader for one run. */
  reader(): Reader;
}

const number = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);
export const usage = (prompt: unknown, completion: unknown, ...cached: unknown[]): HarnessEvent => ({ kind: 'usage', prompt: cached.reduce<number>((s, c) => s + number(c), number(prompt)), completion: number(completion) });

/** Sorts a message from a tool into HIVE's own kinds of failure. The kind decides whether another attempt makes sense. */
export function failure(message: unknown): HarnessEvent {
  const text = (typeof message === 'string' ? message : JSON.stringify(message ?? 'no reason given')).replace(/\s+/g, ' ').trim().slice(0, 400);
  if (/not logged in|log ?in|authenticat|unauthorized|invalid api key|401|403/i.test(text)) return { kind: 'error', code: 'forbidden', message: `The tool could not sign in: ${text}` };
  if (/usage limit|rate.?limit|quota|429|overloaded|529|credit/i.test(text)) return { kind: 'error', code: 'provider_unavailable', message: `The account of the tool has no capacity now: ${text}` };
  if (/ECONNREFUSED|connection|unable to connect|fetch failed|ENOTFOUND|timed? ?out/i.test(text)) return { kind: 'error', code: 'provider_unavailable', message: `The tool could not reach its model: ${text}` };
  return { kind: 'error', code: 'provider_error', message: `The tool reported: ${text}` };
}
