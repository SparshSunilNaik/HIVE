# Tests

Everything runs on your computer. The repository has no workflows.

```sh
npm install
npm run check        # types, unit tests and browser tests, about a minute
```

| Command | What it tests | Needs |
| --- | --- | --- |
| `npm run typecheck` | Server, page, website and tests | |
| `npm test` | Scheduler, storage, recovery, updates of old data, checks, security, command line, MCP, adapters with a stand-in tool | Some tests need macOS for its sandbox and say so when they are skipped |
| `npm run test:e2e` | The app and the website in a real browser | `npx playwright install chromium`, once |
| `npm run test:tools` | The coding tools that are installed, with throwaway settings and scripted model answers. No account and no cost | At least one coding tool |
| `npm run test:model` | A mission with your local model | Ollama with a chat model |
| `node test/model/tools.ts` | A repair by each coding tool with your local model | Both, and up to half an hour |
| `npm run bench` | Speed, memory, frames | About a minute with nothing else running |

`HIVE_BROWSER=firefox npm run test:e2e` tests another engine: `chromium`, `firefox`, `webkit`, or `chrome` for the installed one.

Tests use their own ports and temporary folders. They do not touch `data/`, your running HIVE, or the settings of your coding tools.

A fix starts with a test that fails. [The register of findings](release/findings.md) shows how that looks.
