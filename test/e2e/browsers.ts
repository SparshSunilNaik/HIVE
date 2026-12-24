import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, firefox, webkit, type Browser, type BrowserType } from 'playwright';

/** HIVE_BROWSER chooses the engine for all browser tests: chromium (the default), firefox, webkit, or chrome for the installed one. */
export const ENGINE = process.env.HIVE_BROWSER ?? 'chromium';
const engines: Record<string, BrowserType> = { chromium, chrome: chromium, firefox, webkit };
/** Every engine has its own ports, so that two can be tested at the same time. */
export const SHIFT = 20 * Object.keys(engines).indexOf(ENGINE);
export function launch(): Promise<Browser> {
  const type = engines[ENGINE];
  if (!type) throw new Error(`HIVE_BROWSER must be one of: ${Object.keys(engines).join(', ')}`);
  if (ENGINE !== 'firefox') return type.launch(ENGINE === 'chrome' ? { channel: 'chrome' } : {});
  // Firefox insists on a folder in the Library of the user. It gets a home of its own, so that tests leave nothing there.
  const home = join(tmpdir(), 'hive-firefox-home');
  mkdirSync(join(home, 'Library/Application Support'), { recursive: true });
  return type.launch({ env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home } });
}
