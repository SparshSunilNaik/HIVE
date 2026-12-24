import type { MissionMode } from './contracts.ts';

export interface SuiteInfo {
  id: string; title: string; summary: string; mode: MissionMode; measures: string; repeats: number; about: string;
  conditions: { id: string; label: string; note: string; agents: number; workers: number }[];
}
export interface LabRun { wallMs: number; correct: number; completed: number; jobs: number }
/** Counts are totals over all repeats. `wallMs` is the median of the repeats. */
export interface ConditionResult {
  id: string; label: string; note: string; agents: number; workers: number;
  jobs: number; completed: number; correct: number; wallMs: number; minMs: number; maxMs: number;
  /** Time in which no task was running. */
  idleMs: number;
  tasks: number; retries: number; messages: number; modelCalls: number; /** Runs of coding tools. Missing in experiments from before 1.0. */ toolRuns?: number; tokens: number; cpuMs: number; peakWorkers: number; peakModel: number; runs: LabRun[];
}
export interface Experiment {
  id: string; suite: string; title: string; state: 'running' | 'completed' | 'failed' | 'cancelled'; error: string | null; createdAt: number; finishedAt: number | null;
  mode: MissionMode; model: string | null; repeats: number; results: ConditionResult[]; findings: string[]; progress: number;
}
