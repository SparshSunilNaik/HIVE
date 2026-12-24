# HIVE for other programs

Other programs can use HIVE in three ways: a command line, an MCP server and an HTTP interface. All three offer the same things and obey the same rule: **a program can plan, but the owner starts.**

## Command line

`./hive` in the project folder is the command. To call it from anywhere, link it into a folder on your search path yourself, for example `ln -s "$PWD/hive" ~/.local/bin/hive`. HIVE does not install itself.

```sh
./hive status
./hive doctor                                  # checks this computer, changes nothing
./hive executors list                          # who can carry out tasks
./hive executors inspect codex
./hive mission preview "Compare the two offers" -i a.md -i b.md
./hive mission create  "Compare the two offers" -i a.md -i b.md
./hive mission start msn_0123456789abcdef --wait
./hive mission status msn_0123456789abcdef
./hive mission export msn_0123456789abcdef --format md --out result.md
./hive mission cancel msn_0123456789abcdef
```

`./hive help` lists all options. `--json` prints JSON for scripts. Messages about errors go to the error output.

| Exit code | Meaning |
| --- | --- |
| 0 | Done |
| 1 | Failed |
| 2 | Wrong use, such as an unknown option |
| 3 | HIVE is not running |
| 4 | Waiting for your approval |
| 5 | The mission did not complete |

In a terminal, `mission start` shows the plan and asks you. In a script it can only request a start, and you decide in HIVE.

## MCP server

`./hive mcp config claude` prints how to connect Claude Code. `codex`, `pi`, `opencode` and `other` work the same way. The command prints text and changes nothing. All guides connect HIVE to **one project**, not to your whole account, and say how to remove it again. HIVE has to be running.

What to expect in each program, as tested on 24 December 2026:

| Program | Good to know |
| --- | --- |
| Claude Code 2.1.358 | Loads the tools when it needs them. They are called `mcp__hive__hive_status` and so on. |
| Codex 0.167.1 | Asks before each call. `codex exec` cannot ask, so it needs `default_tools_approval_mode = "approve"` below `[mcp_servers.hive]`. That is safe with HIVE, because a start still waits for you, but it is your decision. |
| Pi 1.11.0 | Reaches the tools through its code mode. |
| OpenCode 2.1.4 | Connects in the background. In the first moments the tools may be missing. |

| Tool | What it does |
| --- | --- |
| `hive_status` | Whether HIVE runs and how busy it is |
| `hive_list_executors` | What can carry out tasks |
| `hive_list_strategies` | Ways to work and prepared kinds of missions |
| `hive_recommend` | Suggests a strategy and gives the reasons |
| `hive_preview_mission` | Shows a plan and stores nothing |
| `hive_create_mission` | Stores a mission. Nothing starts |
| `hive_start_mission` | Asks the owner for a start |
| `hive_get_mission` | State, use of limits and next step. Can wait up to a minute |
| `hive_list_missions` | Missions that programs created |
| `hive_list_tasks`, `hive_get_task` | Tasks, attempts and checks |
| `hive_list_agents` | Who worked on a mission |
| `hive_get_artifacts` | Results and their text |
| `hive_get_verification` | Every check, and what the outcome means |
| `hive_pause_mission`, `hive_resume_mission`, `hive_cancel_mission` | Control |
| `hive_export_mission` | The document, the full record or the patch |

There is no tool that runs a command, reads a file, changes a setting or approves anything.

A good first request in your coding tool: *Ask HIVE which strategy fits for comparing these three notes, create the mission, and tell me when I have to approve it.*

## HTTP

The address is `http://127.0.0.1:4483/api/v1`. Send the key from `data/client-key` as `Authorization: Bearer <key>`. Bodies and answers are JSON. An error looks like this:

```json
{ "error": { "code": "invalid_input", "message": "Choose a coding tool first." } }
```

| | |
| --- | --- |
| `GET /status`, `/executors`, `/strategies` | What is there |
| `POST /advise`, `/preview` | Suggest or plan, without storing |
| `GET /missions`, `POST /missions` | List and create |
| `GET /missions/:id`, `/tasks`, `/tasks/:task`, `/agents`, `/artifacts`, `/artifacts/:artifact`, `/checks` | Read |
| `POST /missions/:id/start` with `plan_hash` | Request a start of exactly this plan |
| `POST /missions/:id/pause`, `/resume`, `/cancel` | Control |
| `GET /missions/:id/export?format=md` | `md`, `json` or `patch` |

Addresses outside `/api/v1` belong to the page and can change in every version.

## Rules for programs

- They see missions that programs created, not yours.
- They can name only folders in the list in Settings, "Programs that use HIVE". The list is empty at first.
- They cannot raise limits above yours, and what you paused stays paused.
- **Starting:** you confirm each start. With "Start harmless ones" in Settings, missions run without asking when they use only their own inputs, calculations and a model on this computer.
- **No endless chains:** a tool that works inside a mission and calls HIVE again may create up to three further missions, and those can create none. The same objective is refused, because it would go round in a circle.
