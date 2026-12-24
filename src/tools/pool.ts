import { Worker } from 'node:worker_threads';
import { HiveError } from '../server/errors.ts';
import { abortReason } from '../providers/http.ts';
import type { ToolContext, ToolResult } from './registry.ts';

interface Slot { worker: Worker; busy: boolean; idleTimer: NodeJS.Timeout | null }

/**
 * Runs tools in worker threads, so that a tool that hangs can be stopped and does not block the server.
 * Threads start when needed and end after a short idle time. They are not a security sandbox.
 */
export class ToolPool {
  private slots: Slot[] = [];
  private nextId = 1;
  private readonly idleMs: number;
  constructor(idleMs = 15_000) { this.idleMs = idleMs; }

  get size(): number { return this.slots.length; }

  run(name: string, args: unknown, context: ToolContext, signal: AbortSignal): Promise<ToolResult> {
    if (signal.aborted) return Promise.reject(abortReason(signal));
    const slot = this.slots.find((s) => !s.busy) ?? this.spawn();
    slot.busy = true;
    slot.worker.ref();
    if (slot.idleTimer) clearTimeout(slot.idleTimer);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const done = (keep: boolean) => {
        slot.worker.off('message', onMessage).off('error', onError).off('exit', onExit);
        signal.removeEventListener('abort', onAbort);
        slot.busy = false;
        if (keep) {
          slot.worker.unref();
          slot.idleTimer = setTimeout(() => this.drop(slot), this.idleMs);
          slot.idleTimer.unref();
        } else this.drop(slot);
      };
      const onMessage = (m: { id: number; result?: ToolResult; error?: { code: any; message: string } }) => {
        if (m.id !== id) return;
        done(true);
        if (m.error) reject(new HiveError(m.error.code, m.error.message));
        else resolve(m.result!);
      };
      const onError = (error: Error) => { done(false); reject(new HiveError('worker_crashed', `The worker stopped: ${error.message.slice(0, 200)}`)); };
      const onExit = () => { done(false); reject(new HiveError('worker_crashed', 'The worker stopped unexpectedly.')); };
      const onAbort = () => { done(false); reject(abortReason(signal)); };
      slot.worker.on('message', onMessage).on('error', onError).on('exit', onExit);
      signal.addEventListener('abort', onAbort, { once: true });
      slot.worker.postMessage({ id, name, args, context });
    });
  }

  private spawn(): Slot {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: 256 }, env: {} });
    worker.unref();
    // Without a listener an error in an idle thread would end the process.
    worker.on('error', () => undefined);
    const slot: Slot = { worker, busy: false, idleTimer: null };
    this.slots.push(slot);
    return slot;
  }

  private drop(slot: Slot): void {
    if (slot.idleTimer) clearTimeout(slot.idleTimer);
    this.slots = this.slots.filter((s) => s !== slot);
    void slot.worker.terminate();
  }

  close(): void { for (const slot of [...this.slots]) this.drop(slot); }
}
