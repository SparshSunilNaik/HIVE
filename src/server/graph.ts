import { createHash } from 'node:crypto';
import type { Mission, PermissionScope, Settings, TaskSpec } from '../shared/contracts.ts';
import { HARNESS_IDS, LIMITS } from '../shared/contracts.ts';
import { ROLES } from '../shared/roles.ts';
import { TOOLS } from '../tools/registry.ts';
import { HiveError } from './errors.ts';
import { validate } from './schema.ts';

/** Groups tasks into layers: everything in one layer can run at the same time. Throws when there is a cycle. */
export function layers(tasks: Pick<TaskSpec, 'key' | 'dependsOn'>[]): string[][] {
  const waiting = new Map(tasks.map((t) => [t.key, new Set(t.dependsOn)]));
  const dependents = new Map<string, string[]>();
  for (const t of tasks) for (const d of t.dependsOn) dependents.set(d, [...(dependents.get(d) ?? []), t.key]);
  const out: string[][] = [];
  let layer = tasks.filter((t) => t.dependsOn.length === 0).map((t) => t.key);
  let placed = 0;
  while (layer.length) {
    out.push(layer);
    placed += layer.length;
    const next: string[] = [];
    for (const key of layer) {
      for (const child of dependents.get(key) ?? []) {
        const left = waiting.get(child)!;
        left.delete(key);
        if (left.size === 0) next.push(child);
      }
    }
    layer = next;
  }
  if (placed < tasks.length) {
    const seen = new Set(out.flat());
    const stuck = tasks.filter((t) => !seen.has(t.key)).map((t) => t.key).slice(0, 5);
    throw new HiveError('invalid_plan', `These tasks wait for each other in a circle: ${stuck.join(', ')}.`);
  }
  return out;
}

export function validatePlan(tasks: TaskSpec[], maxTasks: number = LIMITS.tasksPerMission, inputNames: ReadonlySet<string> = new Set()): string[][] {
  if (tasks.length === 0) throw new HiveError('invalid_plan', 'The plan has no tasks.');
  if (tasks.length > Math.min(maxTasks, LIMITS.tasksPerMission)) {
    throw new HiveError('invalid_plan', `The plan has ${tasks.length} tasks, but the budget allows ${maxTasks}.`);
  }
  const keys = new Set<string>();
  for (const task of tasks) {
    if (keys.has(task.key)) throw new HiveError('invalid_plan', `Two tasks are named "${task.key}".`);
    keys.add(task.key);
  }
  for (const task of tasks) {
    const role = ROLES[task.role];
    if (!role) throw new HiveError('invalid_plan', `Task "${task.key}" has an unknown role.`);
    if (task.role === 'courier') throw new HiveError('invalid_plan', 'Couriers deliver messages. They cannot own a task.');
    if ((task.executor === 'model' || task.executor === 'harness') && role.model === 'never') throw new HiveError('invalid_plan', `${role.plural} do not use a model.`);
    if (task.maxAttempts < 1 || task.maxAttempts > 5) throw new HiveError('invalid_plan', `Task "${task.key}" must allow 1 to 5 attempts.`);
    if (!(task.timeoutMs >= 100 && task.timeoutMs <= 30 * 60_000)) throw new HiveError('invalid_plan', `Task "${task.key}" has an invalid time limit.`);
    if (new Set(task.dependsOn).size !== task.dependsOn.length) throw new HiveError('invalid_plan', `Task "${task.key}" lists a dependency twice.`);
    for (const dep of task.dependsOn) {
      if (dep === task.key) throw new HiveError('invalid_plan', `Task "${task.key}" depends on itself.`);
      if (!keys.has(dep)) throw new HiveError('invalid_plan', `Task "${task.key}" depends on "${dep}", which does not exist.`);
    }
    if (task.verifies && !task.dependsOn.includes(task.verifies)) throw new HiveError('invalid_plan', `Task "${task.key}" must depend on the task it checks.`);
    for (const name of task.inputs ?? []) if (!inputNames.has(name)) throw new HiveError('invalid_plan', `Task "${task.key}" reads "${name}", which was not supplied.`);
    if (task.executor === 'tool') {
      const tool = task.tool && Object.hasOwn(TOOLS, task.tool.name) ? TOOLS[task.tool.name] : undefined;
      if (!tool) throw new HiveError('invalid_plan', `Task "${task.key}" asks for a tool that does not exist.`);
      validate(tool.args, task.tool!.args, 'invalid_plan', `${task.key}.args`);
    } else if (task.tool) {
      throw new HiveError('invalid_plan', `Task "${task.key}" names a tool but does not run one.`);
    }
    if (task.executor === 'harness') {
      if (!task.harness || !HARNESS_IDS.includes(task.harness.id)) throw new HiveError('invalid_plan', `Task "${task.key}" asks for an external tool that HIVE does not know.`);
      if ((task.output === 'patch') !== (task.harness.access === 'write')) throw new HiveError('invalid_plan', `Task "${task.key}" must return a patch exactly when it may change files.`);
    } else if (task.harness) throw new HiveError('invalid_plan', `Task "${task.key}" names an external tool but does not run one.`);
    if (task.command && (task.executor !== 'command' || !task.command.length)) throw new HiveError('invalid_plan', `Task "${task.key}" has a command that it cannot run.`);
    if (task.executor === 'simulated' && !task.sim) throw new HiveError('invalid_plan', `Task "${task.key}" has no simulation script.`);
    const allowed = new Set(role.scopes);
    for (const scope of taskScopes(task, 'model.local')) {
      if (!allowed.has(scope)) throw new HiveError('invalid_plan', `${role.plural} are not allowed to use "${scope}".`);
    }
  }
  return layers(tasks);
}

/** The scopes one task needs. Computed from the plan, never taken from model output. */
export function taskScopes(task: Pick<TaskSpec, 'executor' | 'tool' | 'inputs' | 'harness' | 'command'>, modelScope: 'model.local' | 'model.remote'): PermissionScope[] {
  const scopes = new Set<PermissionScope>();
  if (task.executor === 'model') scopes.add(modelScope);
  if (task.inputs?.length) scopes.add('inputs.read');
  if (task.executor === 'harness') { scopes.add(`harness.${task.harness!.id}`); if (task.harness!.access !== 'none') scopes.add('workspace.copy'); }
  if (task.executor === 'command') { scopes.add('workspace.copy'); if (task.command) scopes.add('command.run'); }
  if (task.executor === 'tool') for (const s of TOOLS[task.tool!.name]!.scopes) scopes.add(s);
  return [...scopes];
}

export function requiredScopes(tasks: TaskSpec[], settings: Settings): PermissionScope[] {
  const scopes = new Set<PermissionScope>();
  const modelScope = isRemote(settings) ? 'model.remote' : 'model.local';
  for (const task of tasks) for (const s of taskScopes(task, modelScope)) scopes.add(s);
  return [...scopes].sort();
}

export function isRemote(settings: Settings): boolean {
  if (settings.provider === 'fixture') return false;
  return !isLoopbackUrl(settings.provider === 'ollama' ? settings.ollamaUrl : settings.openaiUrl);
}

export function isLoopbackUrl(url: string): boolean {
  try {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Identifies exactly what the owner reviewed. A changed plan has another hash. */
export function planHash(tasks: TaskSpec[], scopes: PermissionScope[], workspace: string | null, harnesses: Mission['harnesses'] = {}): string {
  return createHash('sha256').update(JSON.stringify([tasks, scopes, workspace, harnesses])).digest('hex').slice(0, 24);
}
