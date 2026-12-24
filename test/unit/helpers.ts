import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { Budget, Settings, TaskSpec } from '../../src/shared/contracts.ts';
import { fixture, type FixtureReply } from '../../src/providers/fixture.ts';
import type { GenerateRequest } from '../../src/providers/types.ts';
import { Db } from '../../src/server/db.ts';
import { Engine, type EngineOptions } from '../../src/server/engine.ts';

export function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'hive-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function setup(t: TestContext, options: EngineOptions & { settings?: Partial<Settings>; path?: string; reply?: (r: GenerateRequest, n: number) => FixtureReply } = {}) {
  const path = options.path ?? join(tempDir(t), 'hive.db');
  const db = new Db(path);
  const provider = fixture(options.reply);
  const engine = new Engine(db, { provider, simStallMs: 600, retryBaseMs: 10, ...options });
  engine.saveSettings({ ...engine.settings, pauseOnPressure: false, ...options.settings });
  let open = true;
  const close = async () => { if (open) { open = false; await engine.close(); db.close(); } };
  t.after(close);
  return { engine, db, provider, path, close, events: (id: string) => db.all('SELECT type, task_id, agent_id, data FROM events WHERE mission_id = ? ORDER BY seq', id).map((e) => ({ ...e, data: JSON.parse(e.data) }) as { type: string; task_id: string; agent_id: string; data: any }) };
}

export const simTask = (key: string, dependsOn: string[] = [], extra: Partial<TaskSpec> = {}, ms = 5): TaskSpec => ({
  key, title: `Task ${key}`, description: key, role: 'analyst', dependsOn, executor: 'simulated', output: 'text', expected: 'text', checks: [],
  priority: 5, maxAttempts: 3, timeoutMs: 20_000, sim: { ms, output: `result ${key}` }, ...extra,
});
export const modelTask = (key: string, dependsOn: string[] = [], extra: Partial<TaskSpec> = {}): TaskSpec => ({ ...simTask(key, dependsOn), executor: 'model', sim: undefined, ...extra });
export const fileTask = (dependsOn: string[]): TaskSpec => ({ ...simTask('file', dependsOn), title: 'File', role: 'archivist', executor: 'system', sim: undefined });

export const launch = (engine: Engine, tasks: TaskSpec[], budget: Partial<Budget> = {}, extra: Partial<Parameters<Engine['launch']>[0]> = {}) => engine.launch({ title: 'Test', objective: 'Test objective', mode: tasks.some((x) => x.executor === 'model') ? 'live' : 'simulation', strategy: 'pipeline', tasks, budget: { maxTasks: 2000, maxAgents: 2000, maxRetries: 1000, ...budget }, ...extra });

export const until = async (what: () => unknown, ms = 5000): Promise<void> => {
  const end = Date.now() + ms;
  while (!what()) { if (Date.now() > end) throw new Error('condition was not met in time'); await new Promise((r) => setTimeout(r, 5)); }
};
