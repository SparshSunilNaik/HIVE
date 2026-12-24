import type { HarnessId } from './contracts.ts';

/** Names and colours of the coding tools, for the page. Everything else about them is in src/harness. */
export const TOOLS: Record<HarnessId, { label: string; color: string }> = {
  claude: { label: 'Claude Code', color: '#ee8a4c' },
  codex: { label: 'Codex', color: '#54b89a' },
  pi: { label: 'Pi', color: '#a884e0' },
  opencode: { label: 'OpenCode', color: '#5a9ae0' },
};
