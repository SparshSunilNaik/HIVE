import type { SiteData } from './page.ts';

/** Set the name here after the license was approved and added to the repository. */
export const license: SiteData['license'] = null;
export const repository = 'https://github.com/SparshSunilNaik/HIVE';
/** What test/tools and test/model/tools.ts showed in December 2026 with qwen3:4b on this computer. Details: docs/integrations.md */
export const tested: SiteData['tested'] = {
  claude: { version: '2.1.358', verified: 'yes', note: 'First try' },
  codex: { version: '0.167.1', verified: 'partly', note: 'It ran and stopped cleanly, but this model found no fix in three tries' },
  pi: { version: '1.11.0', verified: 'yes', note: 'First try' },
  opencode: { version: '2.1.4', verified: 'yes', note: 'Second try' },
};
