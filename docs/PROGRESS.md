# Progress and decisions

State: 1.0.0, in maintenance. Faults and security problems get fixed. No larger features are planned.

## Done since 0.9.0-rc.1

- Audit of the engine with 25 faults found and fixed, and a security review of the new parts with 5 faults found and fixed. [Register](release/findings.md)
- Claude Code, Codex, Pi and OpenCode as executors, on private copies and in a sandbox. [What was tested](integrations.md)
- A command line, an MCP server and an HTTP interface for other programs. [HIVE for other programs](interface.md)
- Two more kinds of missions (change and review a project), two more experiments, reasons for each suggested strategy
- Coding tools and requests of programs in the page, and little helpers in the village
- Updates that save the data first, tested with data of 0.9.0-rc.1
- A public website, tested in four browsers. [Published](https://sparshsunilnaik.github.io/HIVE/) with the owner's permission. [How](website.md)
- Documents for contributors, and the [Apache License 2.0](../LICENSE)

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

The owner allows only runs that publish the website, if they are free. None was needed so far, and there are no workflows. On first inspection the repository had Actions enabled for all actions, with 0 runs. Actions was then turned off for this repository, before the first push. To return to the earlier state: Settings, Actions, General, "Allow all actions".

## Decided by the owner for 1.0.0

- The Apache License 2.0.
- No tests of the coding tools with accounts of their makers. The documents say that this was not tested.
