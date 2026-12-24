import type { HiveEvent, Runtime } from '../src/shared/contracts.ts';

const STORE = 'hive.key';

/**
 * Takes the key from the address once, then removes it from there. It stays in this origin, port included.
 * Any website can open this page with a made-up key, so a key replaces the saved one only when HIVE accepts it.
 */
export async function takeKey(): Promise<void> {
  const found = /[#&]key=([A-Za-z0-9_-]{20,})/.exec(location.hash)?.[1];
  if (!found) return;
  history.replaceState(null, '', '/#/colony');
  const valid = await fetch('/api/templates', { headers: { authorization: `Bearer ${found}` } }).then((r) => r.ok).catch(() => false);
  if (valid || !localStorage.getItem(STORE)) localStorage.setItem(STORE, found);
}
export const forgetKey = (): void => localStorage.removeItem(STORE);
export const saveKey = (key: string): void => localStorage.setItem(STORE, key);

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) { super(message); this.code = code; this.status = status; }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { method, headers: { authorization: `Bearer ${localStorage.getItem(STORE) ?? ''}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  } catch { throw new ApiError('offline', 'HIVE is not answering. Start it again with "npm start".', 0); }
  const value = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(value?.error?.code ?? 'internal', value?.error?.message ?? 'Something went wrong.', response.status);
  return value as T;
}
export const get = <T = any>(path: string): Promise<T> => api<T>('GET', path);
export const post = <T = any>(path: string, body?: unknown): Promise<T> => api<T>('POST', path, body);

export interface Pulse { taskId: string; missionId: string; chars: number }
export interface StreamPart { events?: HiveEvent[]; runtime?: Runtime; pulse?: Pulse }

/** Follows the server. Ends when the connection does; the caller decides when to try again. */
export async function stream(after: number, onPart: (p: StreamPart) => void, signal: AbortSignal): Promise<void> {
  const response = await fetch(`/api/stream?after=${after}`, { headers: { authorization: `Bearer ${localStorage.getItem(STORE) ?? ''}` }, signal });
  if (!response.ok || !response.body) throw new ApiError(response.status === 401 ? 'unauthorized' : 'offline', 'The connection was refused.', response.status);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const line of lines) if (line) onPart(JSON.parse(line));
  }
}

export function download(name: string, mediaType: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mediaType }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
