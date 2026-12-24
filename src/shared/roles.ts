import { HARNESS_IDS } from './contracts.ts';
import type { DepartmentId, OutputSchemaId, PermissionScope, RoleId } from './contracts.ts';

export interface RoleDef {
  id: RoleId;
  label: string;
  plural: string;
  department: DepartmentId;
  summary: string;
  capabilities: string[];
  /** Permission scopes a task of this role may ever use. A mission must also grant them. */
  scopes: PermissionScope[];
  model: 'required' | 'optional' | 'never';
  /** Characters of context the role receives at most. */
  contextChars: number;
  outputs: OutputSchemaId[];
  verification: string;
  /** Share of the colony, before rounding. */
  share: number;
  prompt: string;
}

const compute: PermissionScope[] = ['inputs.read', 'compute'];
/** Roles that may think may do so with a model or with an external tool. The mission must allow each of them. */
const models: PermissionScope[] = ['model.local', 'model.remote', ...HARNESS_IDS.map((id) => `harness.${id}` as const)];

export const ROLES: Record<RoleId, RoleDef> = {
  coordinator: {
    id: 'coordinator', label: 'Coordinator', plural: 'Coordinators', department: 'hall',
    summary: 'Organises a mission, splits up its inputs and supervises groups.',
    capabilities: ['split inputs', 'supervise a group'], scopes: [...compute, 'workspace.read'], model: 'never', contextChars: 4000,
    outputs: ['data', 'text'], verification: 'Every part of the input must be covered exactly once.', share: 4, prompt: '',
  },
  planner: {
    id: 'planner', label: 'Planner', plural: 'Planners', department: 'hall',
    summary: 'Turns an objective into a dependency-aware plan.',
    capabilities: ['draft plans'], scopes: models, model: 'optional', contextChars: 6000,
    outputs: ['plan'], verification: 'Plans are checked for cycles, size and allowed roles before you see them.', share: 4,
    prompt: 'You break an objective into a small set of concrete tasks. Use as few tasks as the objective needs. Tasks that do not need each other must not depend on each other.',
  },
  researcher: {
    id: 'researcher', label: 'Researcher', plural: 'Researchers', department: 'library',
    summary: 'Collects evidence from the sources you supplied.',
    capabilities: ['read supplied documents', 'quote evidence'], scopes: [...models, ...compute, 'workspace.read', 'workspace.copy'], model: 'optional', contextChars: 9000,
    outputs: ['findings', 'text', 'data'], verification: 'Quotes must appear word for word in the source.', share: 20,
    prompt: 'You collect facts from the material you are given. Never add facts that are not in it. When the material does not answer something, say so.',
  },
  analyst: {
    id: 'analyst', label: 'Analyst', plural: 'Analysts', department: 'laboratory',
    summary: 'Processes data and finds patterns.',
    capabilities: ['profile data', 'combine results'], scopes: [...models, ...compute], model: 'optional', contextChars: 10_000,
    outputs: ['text', 'data', 'findings'], verification: 'Numbers are recomputed where code can recompute them.', share: 16,
    prompt: 'You examine information and explain what it shows. Separate what the material states from what you infer.',
  },
  developer: {
    id: 'developer', label: 'Developer', plural: 'Developers', department: 'workshop',
    summary: 'Builds technical solutions, and changes copies of your project.',
    capabilities: ['design solutions', 'run built-in solvers'], scopes: [...models, ...compute, 'workspace.copy'], model: 'optional', contextChars: 10_000,
    outputs: ['text', 'data'], verification: 'Solutions are checked against the stated constraints.', share: 16,
    prompt: 'You produce concrete, workable solutions and state their limits. Prefer the simplest approach that meets the constraints.',
  },
  critic: {
    id: 'critic', label: 'Critic', plural: 'Critics', department: 'bureau',
    summary: 'Challenges assumptions and looks for weaknesses.',
    capabilities: ['review work', 'judge criteria'], scopes: [...models, 'workspace.copy'], model: 'optional', contextChars: 10_000,
    outputs: ['critique'], verification: 'A critique is an opinion. It never counts as proof.', share: 8,
    prompt: 'You review work that someone else produced. Look for errors, unsupported statements and missed requirements. Be specific and fair: pass work that meets the requirements.',
  },
  verifier: {
    id: 'verifier', label: 'Verifier', plural: 'Verifiers', department: 'bureau',
    summary: 'Checks results against objective criteria.',
    capabilities: ['check quotes', 'recompute numbers', 'check constraints'], scopes: [...models, ...compute, 'workspace.read', 'workspace.copy', 'command.run'], model: 'optional', contextChars: 12_000,
    outputs: ['critique', 'data'], verification: 'Uses code wherever the check can be computed.', share: 12,
    prompt: 'You check whether a result meets the requirements it was given. Judge only what you can see. When you cannot tell, answer "uncertain".',
  },
  synthesizer: {
    id: 'synthesizer', label: 'Synthesizer', plural: 'Synthesizers', department: 'studio',
    summary: 'Combines checked results into the final deliverable.',
    capabilities: ['write the deliverable'], scopes: [...models, ...compute], model: 'optional', contextChars: 14_000,
    outputs: ['text', 'data'], verification: 'Citations must point to evidence that exists.', share: 7,
    prompt: 'You combine the results you are given into one clear deliverable for the reader. Do not add new facts. Keep disagreements visible.',
  },
  archivist: {
    id: 'archivist', label: 'Archivist', plural: 'Archivists', department: 'archive',
    summary: 'Files the deliverable with its evidence record. Ordinary code.',
    capabilities: ['assemble the record', 'index artifacts'], scopes: compute, model: 'never', contextChars: 0,
    outputs: ['text'], verification: 'The evidence record is built from stored checks, not from model text.', share: 6, prompt: '',
  },
  courier: {
    id: 'courier', label: 'Courier', plural: 'Couriers', department: 'courtyard',
    summary: 'Represents the delivery of messages between tasks. Ordinary code.',
    capabilities: ['deliver messages'], scopes: [], model: 'never', contextChars: 0,
    outputs: [], verification: 'Every trip is a recorded message.', share: 7, prompt: '',
  },
};

export const ROLE_IDS = Object.keys(ROLES) as RoleId[];

export interface DepartmentDef { id: DepartmentId; label: string; summary: string; roles: RoleId[] }

export const DEPARTMENTS: Record<DepartmentId, DepartmentDef> = {
  hall: { id: 'hall', label: 'Town Hall', summary: 'Objectives arrive here and become plans.', roles: ['coordinator', 'planner'] },
  library: { id: 'library', label: 'Research Library', summary: 'Evidence is gathered from the sources you supplied.', roles: ['researcher'] },
  workshop: { id: 'workshop', label: 'Engineering Workshop', summary: 'Solutions are designed and solvers run.', roles: ['developer'] },
  laboratory: { id: 'laboratory', label: 'Analysis Laboratory', summary: 'Data is processed and results are combined.', roles: ['analyst'] },
  bureau: { id: 'bureau', label: 'Verification Bureau', summary: 'Results are checked before anyone relies on them.', roles: ['verifier', 'critic'] },
  archive: { id: 'archive', label: 'Archive', summary: 'Finished work is filed with its evidence.', roles: ['archivist'] },
  studio: { id: 'studio', label: 'Synthesis Studio', summary: 'The final deliverable is written here.', roles: ['synthesizer'] },
  courtyard: { id: 'courtyard', label: 'Courtyard', summary: 'Agents without a task wait here. Couriers set out from here.', roles: ['courier'] },
};

/** Splits a colony over the roles by share, with at least one agent for every role. */
export function rolePopulation(size: number): Record<RoleId, number> {
  const total = ROLE_IDS.reduce((sum, id) => sum + ROLES[id].share, 0);
  const spare = Math.max(0, size - ROLE_IDS.length);
  const exact = ROLE_IDS.map((id) => ({ id, value: (spare * ROLES[id].share) / total }));
  const out = Object.fromEntries(exact.map(({ id, value }) => [id, 1 + Math.floor(value)])) as Record<RoleId, number>;
  let left = Math.max(size, ROLE_IDS.length) - Object.values(out).reduce((a, b) => a + b, 0);
  for (const { id } of exact.sort((a, b) => (b.value % 1) - (a.value % 1))) {
    if (left-- <= 0) break;
    out[id]++;
  }
  return out;
}
