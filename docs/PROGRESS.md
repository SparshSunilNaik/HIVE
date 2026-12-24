# Progress and decisions

State: 1.0.0-rc.1, release candidate. Not tagged, not released, and later than the last push.

## Done since 0.9.0-rc.1

- Audit of the engine with 25 faults found and fixed, and a security review of the new parts with 5 faults found and fixed. [Register](release/findings.md)
- Claude Code, Codex, Pi and OpenCode as executors, on private copies and in a sandbox. [What was tested](integrations.md)
- A command line, an MCP server and an HTTP interface for other programs. [HIVE for other programs](interface.md)
- Two more kinds of missions (change and review a project), two more experiments, reasons for each suggested strategy
- Coding tools and requests of programs in the page, and little helpers in the village
- Updates that save the data first, tested with data of 0.9.0-rc.1
- A public website, tested in four browsers. [Not published](website.md)
- Documents for contributors, and a [license proposal](release/license-proposal.md)

## Decisions

| Decision | Reason |
| --- | --- |
| Own engine instead of FORGE | HIVE needs dependency graphs and leases per mission. FORGE was read, not changed. |
| Key in a header, no cookies | Browsers share cookies between all ports of a computer. |
| Models get no tools | Hostile text in a document then has nothing to act with. |
| Coding tools work on copies and hand over a patch | The owner's project cannot be damaged, and competing changes cannot mix. |
| Programs plan, the owner starts | A confused model in another program must not spend time, money or trust. |
| A small description per tool instead of a plugin system | Four tools fit. More machinery would help nobody yet. |
| Git never reads the settings of a project | They can start programs in more ways than one can switch off. |
| Outcomes in words, not percentages | A percentage would claim a precision that nobody measured. |
| Cutaway village | Every agent is visible at once. See [design](design.md). |
| No server dependencies | Less to trust and to update. |

## GitHub Actions

No run is authorised, and there are no workflows. On first inspection the repository had Actions enabled for all actions, with 0 runs. Actions was then turned off for this repository, before the first push. To return to the earlier state: Settings, Actions, General, "Allow all actions".

## Waiting for the owner

- Whether the repository stays public. It was changed to public on 24 December 2026, before this version was ready.
- The license, the publication of the website (which needs an Actions run by GitHub), and the release of 1.0.0.
- Tests of the coding tools with their own accounts.
