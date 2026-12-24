# Progress and decisions

State: 0.9.0-rc.1, release candidate. Not tagged and not released.

## Done

- Engine: missions, dependency graphs, leases, retries, budgets, approvals, pause, cancel, emergency stop, crash recovery
- Ten roles and custom roles, six strategies, eight templates, two labelled demos
- Tools for tables, packing, folders, quotes and arithmetic, in worker threads
- Models through Ollama and OpenAI-compatible servers, scripted answers for tests
- Laboratory with four experiments
- Colony, missions, agents, laboratory, journal with replay, settings
- 63 unit tests, 19 browser and accessibility tests, one real-model test, benchmark, documentation
- Independent security review with 13 findings, all fixed

## Decisions

| Decision | Reason |
| --- | --- |
| Own engine instead of FORGE | HIVE needs dependency graphs and leases per mission. FORGE was read, not changed. |
| Key in a header, no cookies | Browsers share cookies between all ports of a computer. |
| Models get no tools | Hostile text in a document then has nothing to act with. |
| Outcomes in words, not percentages | A percentage would claim a precision that nobody measured. |
| Cutaway village | Every agent is visible at once. See [design](design.md). |
| No server dependencies | Less to trust and to update. |

## GitHub Actions

No run is authorised, and there are no workflows. On first inspection the repository had Actions enabled for all actions, with 0 runs. Actions was then turned off for this repository, before the first push. To return to the earlier state: Settings, Actions, General, "Allow all actions".

## Later

Learning which strategy fits, remote workers, university computers, Windows packaging, external memory, GitHub Pages, native apps.
