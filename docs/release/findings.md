# Findings register

Faults found while HIVE went from 0.9.0-rc.1 to 1.0.0. Severity says what a fault could do to the owner's work.

**Reproduced** means that a test or a script showed the fault on the old code before it was fixed.
Tests are in `test/unit/stabilise.test.ts` unless another file is named.

## Correctness audit of 0.9.0-rc.1

An independent reviewer read and ran a frozen copy of the code.

| # | Severity | Fault | Reproduced | State |
| --- | --- | --- | --- | --- |
| C1 | Critical | A mission stayed "running" for ever when a check failed for good and its replacement rejected the work | yes | fixed, test |
| C2 | High | "Evidence checked" was shown when only a word limit had been checked | yes | fixed, test |
| C3 | High | Of a document with 1,000,000 characters only 215,514 were read, and the result claimed full coverage | yes | fixed, test |
| C4 | High | Waiting for approval used up the working time of a mission | yes | fixed, test |
| C5 | Medium | A final check that stayed undecided did not make a result "disputed", although the documentation said so | yes | fixed, test |
| C6 | Medium | "Step by step" was "disputed" although the final version had corrected the draft | yes | fixed, test |
| C7 | Medium | "Plan, do, check" could ignore the supplied documents without saying so | yes | fixed, test |
| C8 | Medium | Rounded arithmetic was called exact (`0.1+0.2`, `2^64+1`) | yes | fixed, test |
| C9 | Medium | The guard against processor load was reset between two tasks and never held work back | yes | fixed, test |
| C10 | Medium | Parallel model calls went far over the token limit | yes | fixed, test |
| C11 | Medium | An agent standing in for another role used the instructions and model of its own custom role | yes | fixed, test |
| C12 | Medium | A table column that adds up to zero was "disputed" because of rounding | yes | fixed, test |
| C13 | Medium | "Stop all" could not be pressed while a plan was drafted | read in code | fixed |
| C14 | Medium | An open journal had a gap after a lost connection | read in code | fixed |
| C15 | Medium | `npm stop` said "not running" when HIVE was busy | yes | fixed, test |
| C16 | Low | "At most 10 words" could never be met | yes | fixed, test |
| C17 | Low | A corrected task did not hear about its newest fault | yes | fixed, test |
| C18 | Low | Stopping HIVE while a plan was drafted made the mission fail | yes | fixed, test |
| C19 | Low | The time limit did not stop work that was already running | yes | fixed, test |
| C20 | Low | Shrinking the colony removed custom specialists first, and texts described custom agents wrongly | yes | fixed, test |
| C21 | Low | The page did not count failed attempts | yes | fixed, test |
| C22 | Low | The event stream skipped events for a client more than 5,000 events behind | yes | fixed, test |
| C23 | Low | Deleting a mission while its plan was drafted left an event behind | yes | fixed, test |
| C24 | Low | The page kept the tasks of all finished missions in memory | read in code | fixed, test |
| C25 | Low | The documentation gave coordinators a role they do not have | read in text | fixed |

## Security review of the coding tools and the interface for programs

Another independent reviewer read and ran a frozen copy (commit `d13c918`). None of this code was in 0.9.0-rc.1. Tests: `test/unit/workspace.test.ts`.

| # | Severity | Fault | Reproduced | State |
| --- | --- | --- | --- | --- |
| S1 | High | A project whose Git configuration names a program for missing objects could start that program outside the sandbox, when HIVE listed the files | yes | fixed, test. Git no longer sees the configuration of a project |
| S2 | Medium | Files such as `.npmrc`, `.git-credentials`, `prod.env` and `terraform.tfvars` were copied for the tool | yes | fixed, test |
| S3 | Medium | A project could tell Git to track the settings that HIVE writes for a tool, so that they became part of the patch. New files that the project ignores were missing without a word | yes | fixed, test. The report names them |
| S4 | Medium | A repository that a tool creates inside the copy was only refused after Git had looked at it. Found while fixing S1 | yes, that it was looked at | fixed, test |
| S5 | High | A tool that used the owner's account could write into its whole own folder in the home folder, where settings, hooks and extensions run later without a sandbox. The other tools refused by themselves. Pi has no limits of its own, and the real program overwrote its login file in a decoy home folder. Found after the review, while checking S1 on all paths | yes, with real Pi | fixed, test. Each tool may write only named files, and Pi none |

S1, S4 and S5 are also covered by `test/unit/escape.test.ts` and, with the four real tools, by `test/tools/hostile.test.ts`. Git now runs inside the macOS sandbox as a second layer.

The reviewer found no fault in: the keys and origin checks, the separation of programs and owner, the handling of commands, links and paths, the display of model text, and the filter for environment variables.
