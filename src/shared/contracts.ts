/** Data contracts shared by the server and the browser. Types and constants only: no behaviour. */

export const VERSION = '0.9.0-rc.1';

export type RoleId =
  | 'coordinator' | 'planner' | 'researcher' | 'analyst' | 'developer'
  | 'critic' | 'verifier' | 'synthesizer' | 'archivist' | 'courier';

export type DepartmentId = 'hall' | 'library' | 'workshop' | 'laboratory' | 'bureau' | 'archive' | 'studio' | 'courtyard';

/** How a mission's work is produced. Shown everywhere a mission is shown. */
export type MissionMode = 'simulation' | 'deterministic' | 'live';

export type StrategyId = 'direct' | 'pipeline' | 'map_reduce' | 'planner_executor_verifier' | 'competing' | 'hierarchical';

export type MissionState = 'planning' | 'planned' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
export const TERMINAL_MISSION: readonly MissionState[] = ['completed', 'failed', 'cancelled'];

export type TaskState =
  | 'pending' | 'ready' | 'awaiting_approval' | 'running' | 'retry_wait'
  | 'succeeded' | 'failed' | 'cancelled' | 'blocked';
export const TERMINAL_TASK: readonly TaskState[] = ['succeeded', 'failed', 'cancelled', 'blocked'];

/** What carries out one task. Only `model` tasks occupy a model slot. */
export type ExecutorKind = 'model' | 'tool' | 'system' | 'simulated';

/** What a mission's result is worth. Never a percentage. */
export type Outcome = 'verified' | 'evidence_checked' | 'reviewed' | 'unverified' | 'disputed' | 'simulated';

export type Verdict = 'pass' | 'fail' | 'uncertain';
/** `objective`: computed by code against facts. `structure`: shape and size only. `model`: another model's opinion. */
export type CheckMethod = 'objective' | 'structure' | 'model' | 'simulated';

export type PermissionScope = 'model.local' | 'model.remote' | 'inputs.read' | 'workspace.read' | 'compute';

export type OutputSchemaId = 'text' | 'findings' | 'critique' | 'plan' | 'data';

export type CheckSpec =
  | { kind: 'min_chars'; value: number }
  | { kind: 'max_words'; value: number }
  | { kind: 'must_mention'; value: string }
  | { kind: 'min_findings'; value: number }
  | { kind: 'quotes_in_source' }
  | { kind: 'citations_exist' }
  | { kind: 'tool_verdict' }
  | { kind: 'expected_answer'; value: string };

export interface SimSpec {
  ms: number;
  output: string;
  /** Attempts that fail on purpose, in order. */
  failures?: ('crash' | 'bad_output' | 'stall')[];
  verdict?: Verdict;
}

export interface TaskSpec {
  key: string;
  title: string;
  description: string;
  role: RoleId;
  dependsOn: string[];
  executor: ExecutorKind;
  tool?: { name: string; args: Record<string, unknown> };
  /** Names of mission inputs this task may read. */
  inputs?: string[];
  /** Characters of the first input this task covers, when it covers only a part. */
  range?: [number, number];
  output: OutputSchemaId;
  expected: string;
  checks: CheckSpec[];
  priority: number;
  maxAttempts: number;
  timeoutMs: number;
  /** Waits for the owner before it runs. */
  gate?: boolean;
  /** Dependents may continue without it. */
  optional?: boolean;
  /** The task whose result this one judges. */
  verifies?: string;
  sim?: SimSpec;
}

export interface Budget {
  maxTasks: number;
  maxAgents: number;
  maxParallel: number;
  maxModelCalls: number;
  maxTokens: number;
  maxDurationMs: number;
  maxRetries: number;
  maxReplans: number;
  maxOutputBytes: number;
  maxMessages: number;
}

export interface Usage {
  modelCalls: number;
  promptTokens: number;
  completionTokens: number;
  retries: number;
  replans: number;
  messages: number;
  outputBytes: number;
  /** Time spent running, without pauses. */
  activeMs: number;
}

export interface MissionInput { name: string; mediaType: string; text: string }

export interface Mission {
  id: string;
  title: string;
  objective: string;
  constraints: string[];
  acceptance: string[];
  strategy: StrategyId;
  mode: MissionMode;
  template: string | null;
  state: MissionState;
  budget: Budget;
  usage: Usage;
  requiredScopes: PermissionScope[];
  grantedScopes: PermissionScope[];
  workspace: string | null;
  planHash: string | null;
  planNote: string | null;
  seed: number;
  model: string | null;
  outcome: Outcome | null;
  error: string | null;
  experimentId: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface Task extends Omit<TaskSpec, 'sim' | 'checks'> {
  id: string;
  missionId: string;
  checks: CheckSpec[];
  state: TaskState;
  attempt: number;
  agentId: string | null;
  model: string | null;
  error: string | null;
  artifactId: string | null;
  replacedBy: string | null;
  readyAt: number | null;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface Agent {
  id: string;
  name: string;
  role: RoleId;
  customRole: string | null;
  seed: number;
  completed: number;
  failed: number;
}

export interface CustomRole { id: string; name: string; base: RoleId; instructions: string; model: string | null }

export interface Artifact {
  id: string;
  missionId: string;
  taskId: string | null;
  agentId: string | null;
  name: string;
  kind: 'input' | 'result' | 'verification' | 'deliverable';
  mediaType: string;
  version: number;
  sha256: string;
  bytes: number;
  sources: string[];
  createdAt: number;
}

export interface Verification {
  id: number;
  missionId: string;
  taskId: string;
  attempt: number;
  check: string;
  method: CheckMethod;
  verdict: Verdict;
  detail: string;
  at: number;
}

export type MessageType =
  | 'assignment' | 'evidence' | 'dependency_result' | 'verification_result'
  | 'conflict' | 'replan_request' | 'completion';

export interface HiveEvent {
  seq: number;
  at: number;
  type: string;
  missionId: string | null;
  taskId: string | null;
  agentId: string | null;
  data: Record<string, any>;
}

export interface Runtime {
  halted: boolean;
  hold: string | null;
  lowPower: boolean;
  activeWorkers: number;
  maxWorkers: number;
  activeModel: number;
  maxModel: number;
  activeTools: number;
  queued: number;
  agents: number;
  /** Measured by HIVE on this computer, or null when not sampled. */
  measured: { loadPercent: number | null; memoryPressure: 'normal' | 'warn' | 'critical' | 'unknown'; rssBytes: number };
}

export interface Settings {
  provider: 'ollama' | 'openai' | 'fixture';
  ollamaUrl: string;
  openaiUrl: string;
  allowRemote: boolean;
  defaultModel: string;
  roleModels: Partial<Record<RoleId, string>>;
  contextTokens: number;
  outputTokens: number;
  maxWorkers: number;
  maxModelSlots: number;
  maxQueued: number;
  colonySize: number;
  lowPower: boolean;
  pauseOnPressure: boolean;
  maxLoadPercent: number;
  budget: Budget;
  appearance: {
    time: 'auto' | 'day' | 'night';
    animation: 'full' | 'calm' | 'off';
    bubbles: boolean;
    nameplates: boolean;
    sound: boolean;
  };
}

export const DEFAULT_BUDGET: Budget = {
  maxTasks: 60,
  maxAgents: 40,
  maxParallel: 6,
  maxModelCalls: 40,
  maxTokens: 120_000,
  maxDurationMs: 30 * 60_000,
  maxRetries: 12,
  maxReplans: 2,
  maxOutputBytes: 4_000_000,
  maxMessages: 2_000,
};

export const DEFAULT_SETTINGS: Settings = {
  provider: 'ollama',
  ollamaUrl: 'http://127.0.0.1:11434',
  openaiUrl: '',
  allowRemote: false,
  defaultModel: '',
  roleModels: {},
  contextTokens: 8192,
  outputTokens: 1200,
  maxWorkers: 6,
  maxModelSlots: 1,
  maxQueued: 5000,
  colonySize: 48,
  lowPower: false,
  pauseOnPressure: true,
  maxLoadPercent: 95,
  budget: DEFAULT_BUDGET,
  appearance: { time: 'auto', animation: 'full', bubbles: true, nameplates: false, sound: false },
};

/** Hard ceilings. Settings cannot raise a value beyond these. */
export const LIMITS = {
  workers: 16, modelSlots: 4, agents: 2000, queued: 20_000, tasksPerMission: 2000,
  inputBytes: 2_000_000, inputs: 40, objectiveChars: 4000,
} as const;

export interface MissionDetail {
  mission: Mission;
  tasks: Task[];
  artifacts: Artifact[];
  verifications: Verification[];
}

export interface Snapshot {
  version: string;
  seq: number;
  agents: Agent[];
  roles: CustomRole[];
  missions: Mission[];
  tasks: Task[];
  runtime: Runtime;
  settings: Settings;
}

export interface TemplateInfo {
  id: string;
  title: string;
  summary: string;
  mode: MissionMode;
  strategy: StrategyId;
  objective: string;
  needs: 'nothing' | 'text' | 'csv' | 'json' | 'folder' | 'objective';
  sampleInputs: MissionInput[];
  demo?: boolean;
}

export interface CreateMission {
  title?: string;
  objective: string;
  template?: string | null;
  strategy?: StrategyId;
  mode?: MissionMode;
  constraints?: string[];
  acceptance?: string[];
  inputs?: MissionInput[];
  workspace?: string | null;
  budget?: Partial<Budget>;
  seed?: number;
  gateFinal?: boolean;
  /** The owner agrees that a model server outside this computer sees the objective and documents to draft the plan. */
  allowRemoteDraft?: boolean;
}

export const isTerminalTask = (s: TaskState): boolean => TERMINAL_TASK.includes(s);
export const isTerminalMission = (s: MissionState): boolean => TERMINAL_MISSION.includes(s);
