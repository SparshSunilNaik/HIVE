import { HiveError, asHiveError, redact } from '../server/errors.ts';

const MAX_RESPONSE = 4_000_000;

export async function request(url: string, init: RequestInit & { signal: AbortSignal }): Promise<Response> {
  let response: Response;
  try {
    // A redirect could move the request, with its key, to another host.
    response = await fetch(url, { ...init, redirect: 'error' });
  } catch (error) {
    if (init.signal.aborted) throw abortReason(init.signal);
    throw new HiveError('provider_unavailable', `No answer from the model server at ${new URL(url).host}. Is it running?`);
  }
  if (response.ok) return response;
  const body = redact((await response.text().catch(() => '')).slice(0, 5000)).slice(0, 300);
  if (response.status === 404) throw new HiveError('model_missing', `The model server does not have this model. ${body}`.trim());
  if (response.status === 401 || response.status === 403) throw new HiveError('forbidden', 'The model server refused the key.');
  if (response.status >= 500 || response.status === 429) throw new HiveError('provider_error', `The model server answered ${response.status}. ${body}`.trim());
  throw new HiveError('invalid_input', `The model server rejected the request (${response.status}). ${body}`.trim());
}

export function abortReason(signal: AbortSignal): HiveError {
  return signal.reason instanceof HiveError ? signal.reason : asHiveError(signal.reason ?? new DOMException('Aborted', 'AbortError'));
}

/** Reads a streamed body line by line, with a limit on its total size. */
export async function* lines(response: Response, signal: AbortSignal): AsyncGenerator<string> {
  if (!response.body) throw new HiveError('provider_error', 'The model server sent an empty answer.');
  const decoder = new TextDecoder();
  let buffer = '';
  let total = 0;
  try {
    for await (const chunk of response.body) {
      total += chunk.byteLength;
      if (total > MAX_RESPONSE) throw new HiveError('provider_error', 'The model server sent more than HIVE accepts.');
      buffer += decoder.decode(chunk, { stream: true });
      let at: number;
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (line) yield line;
      }
    }
  } catch (error) {
    if (signal.aborted) throw abortReason(signal);
    if (error instanceof HiveError) throw error;
    throw new HiveError('provider_error', 'The connection to the model server broke.');
  }
  if (buffer.trim()) yield buffer.trim();
}
