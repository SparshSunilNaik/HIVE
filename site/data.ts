import type { SiteData } from './page.ts';

/** Set the name here after the license was approved and added to the repository. */
export const license: SiteData['license'] = null;
export const repository = 'https://github.com/SparshSunilNaik/HIVE';
/** The versions that were tested in December 2026 on this computer. How: docs/integrations.md.
 * `described` is what test/model/tools.ts printed: successes and attempts. The last column comes from site/results.json. */
export const tested: SiteData['tested'] = { claude: { version: '2.1.358', described: [2, 2] }, codex: { version: '0.167.1', described: [1, 2] }, pi: { version: '1.11.0', described: [2, 2] }, opencode: { version: '2.1.4', described: [2, 2] } };
