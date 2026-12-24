# Acceptance of 1.0.0

The owner named 26 criteria. Each one has its evidence here, and what is missing.

"Live" means the real program with a real model. "Scripted" means the real program with answers from a script. [Details](../integrations.md)

| # | Criterion | State | Evidence |
| --- | --- | --- | --- |
| 1 | Core functions are stable | met | Unit tests, and browser tests in four engines ([tests](../testing.md)) |
| 2 | Known critical and high faults are fixed | met | [Register](findings.md): 1 critical and 5 high, all fixed with tests |
| 3 | Data survives updates | met | `test/unit/upgrade.test.ts` with data of the published 0.9.0-rc.1, and an update of a copy of the owner's own data: every row kept |
| 4 | Scheduling and recovery are reliable | met | `engine.test.ts`, `lifecycle.test.ts` and `stabilise.test.ts`, some of which kill the process |
| 5 | Limits are enforced | met | Tests for tokens, calls, time, runs, workers, memory and processor load |
| 6 | Architecture for external executors | met | `src/harness`, [adapter guide](../adapters.md) |
| 7 | Claude Code | met | Live with a local model, and scripted. **Not tested:** with an account |
| 8 | Codex | met, with a remark | Scripted, complete. Live with a local model it succeeded once in two attempts. **Not tested:** with an account |
| 9 | Pi | met | As Claude Code. Identified as `earendil-works/pi` |
| 10 | One more tool | met | OpenCode 2, as Claude Code |
| 11 | Support levels are documented | met | [Integrations](../integrations.md) |
| 12 | MCP server | met | `test/unit/outside.test.ts` |
| 13 | Tools can submit and inspect missions | met | `test/tools/clients.test.ts`: all four real programs create a mission in HIVE, with scripted model answers |
| 14 | Delegation is bounded | met | Tests for depth, number, circles and the start by the owner |
| 15 | Workspaces are controlled | met | `test/unit/workspace.test.ts` and `escape.test.ts`: copies, secrets, links, patches, sandbox. `test/tools/hostile.test.ts` with the four real tools |
| 16 | Cancelling and cleaning up | met | Tests with programs that ignore signals, and with a crash of HIVE |
| 17 | The pixel colony is preserved | met | [Pictures](../images/03-active-mission.jpg), compare with 0.9.0-rc.1 in the history |
| 18 | Tools appear in the interface | met | [Settings](../images/18-coding-tools.jpg), [agent](../images/20-coding-agent.jpg), `test/e2e/tools.test.ts` |
| 19 | The laboratory is reproducible | met | Fixed problems and seeds. `node scripts/lab-results.ts` measures again. Times differ between computers and runs |
| 20 | The local tests pass | met | `npm run check`, `npm run test:tools` |
| 21 | Ready for the public | met | README, contributing, security, conduct, templates |
| 22 | License | met | [Apache License 2.0](../../LICENSE), chosen by the owner. [Parts of others](../../THIRD-PARTY.md), `test/unit/license.test.ts` |
| 23 | Website | met | [Public](https://sparshsunilnaik.github.io/HIVE/). `test/e2e/site.test.ts` passed on the published copy in four browsers. [How it is made](../website.md) |
| 24 | No sensitive data | met, with a remark | Search of all commits, texts and pictures. The history names the author's e-mail address, as Git always does |
| 25 | No GitHub Actions runs | met | 0 runs, 0 workflows, Actions turned off |
| 26 | No paid use | met | All model answers came from scripts or from `qwen3:4b` on this computer |
