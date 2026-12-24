export interface GenerateRequest {
  model: string;
  system: string;
  prompt: string;
  /** JSON Schema of the answer. */
  schema?: Record<string, unknown>;
  schemaName?: string;
  maxTokens: number;
  contextTokens: number;
  temperature: number;
  seed: number;
  /** How long the server may keep the model in memory afterwards. */
  keepAlive?: string;
}

export interface GenerateResult {
  text: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  /** False when the server did not report token counts and HIVE estimated them. */
  measured: boolean;
}

export interface ModelInfo { name: string; bytes: number | null; family: string | null; chat: boolean }
export interface Health { ok: boolean; detail: string; version?: string; models: ModelInfo[] }

export interface Provider {
  id: 'ollama' | 'openai' | 'fixture';
  health(signal?: AbortSignal): Promise<Health>;
  generate(request: GenerateRequest, signal: AbortSignal, onProgress: (chars: number) => void): Promise<GenerateResult>;
  /** Frees the memory a model uses, where the server supports it. */
  unload?(model: string): Promise<void>;
}

export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);
