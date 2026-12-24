export type ErrorCode =
  | 'invalid_input' | 'invalid_plan' | 'invalid_output' | 'invalid_state' | 'not_found' | 'forbidden' | 'unauthorized'
  | 'limit_exceeded' | 'conflict' | 'cancelled' | 'timeout' | 'stalled' | 'worker_crashed' | 'check_failed'
  | 'provider_unavailable' | 'provider_error' | 'model_missing' | 'context_exceeded' | 'internal';

/** Errors that another attempt may overcome. Everything else fails at once. */
const RETRYABLE: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  'invalid_output', 'timeout', 'stalled', 'worker_crashed', 'check_failed', 'provider_unavailable', 'provider_error',
]);

const STATUS: Partial<Record<ErrorCode, number>> = {
  invalid_input: 400, invalid_plan: 422, unauthorized: 401, forbidden: 403, not_found: 404,
  conflict: 409, invalid_state: 409, limit_exceeded: 429, provider_unavailable: 503,
};

export interface TokenUse { promptTokens: number; completionTokens: number }

export class HiveError extends Error {
  readonly code: ErrorCode;
  /** Tokens a model used before the failure, when the server reported them. */
  readonly usage?: TokenUse;
  constructor(code: ErrorCode, message: string, usage?: TokenUse) {
    super(message);
    if (usage) this.usage = usage;
    this.name = 'HiveError';
    this.code = code;
  }
  get retryable(): boolean { return RETRYABLE.has(this.code); }
  get status(): number { return STATUS[this.code] ?? 500; }
}

export function asHiveError(error: unknown): HiveError {
  if (error instanceof HiveError) return error;
  if (error instanceof Error && error.name === 'AbortError') return new HiveError('cancelled', 'The work was cancelled.');
  return new HiveError('internal', redact(error instanceof Error ? error.message : String(error)));
}

const SECRETS = [
  /\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];
const ASSIGNED = /\b((?:api[_-]?key|secret|password|passwd|token|access[_-]?key)\s{0,4}["']?\s{0,4}[:=]\s{0,4}["']?)([^\s"',;]{8,})/gi;

/** Removes well-known credential shapes. A safety net for logs and events, not a guarantee. */
export function redact(text: string): string {
  let out = text;
  // The key of the model server in any shape: a server may repeat it in an error.
  const key = process.env.HIVE_OPENAI_API_KEY;
  if (key && key.length >= 6) out = out.replaceAll(key, '[redacted]');
  for (const pattern of SECRETS) out = out.replace(pattern, '[redacted]');
  return out.replace(ASSIGNED, '$1[redacted]');
}
