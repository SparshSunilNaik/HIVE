# Coding tools

HIVE and coding tools can work together in two directions. Each works without the other.

- **HIVE hands work to a tool.** An agent gets a task such as "propose a change", and Claude Code, Codex, Pi or OpenCode carries it out in a private copy of your project.
- **A tool uses HIVE.** Claude Code and the others can plan missions in HIVE, follow them and read the results. You start them. See [HIVE for other programs](interface.md).

## What was tested, and how

Checked on 24 December 2026, on macOS with an Apple M4. There are three kinds of evidence, and they do not mean the same:

- **Live:** the real program with a real language model (`qwen3:4b`) on this computer. It shows that everything works together.
- **Scripted:** the real program, but a script gives the answers of the model. It shows that HIVE starts, limits, understands and stops the program correctly. It says nothing about the quality of its work.
- **Stand-in:** a small test program that prints what the real one prints. It shows only that HIVE's own code is right.

**No run used an account.** That would use up a subscription or cost money, so the owner has to decide about it.

| | Claude Code | Codex | Pi | OpenCode |
| --- | --- | --- | --- | --- |
| Tested version | 2.1.358 | 0.167.1 | 1.11.0 | 2.1.4 |
| Made by | Anthropic | OpenAI | Earendil Works | Anomaly |
| License of the tool | Proprietary | Apache-2.0 | MIT | MIT |
| **HIVE hands work to the tool** | | | | |
| Makes a change that the task describes, tests pass | live, 2 of 2 | live, **1 of 2** | live, 2 of 2 | live, 2 of 2 |
| Finds and repairs a small mistake by itself | live, **0 of 1** | live, **0 of 1** | live, **0 of 1** | live, **0 of 1** |
| Reads, changes its copy, hands over a patch | scripted | scripted | scripted | scripted |
| Reports progress and tokens | scripted | scripted | scripted | scripted |
| Stops with all its processes | scripted | scripted | scripted | scripted |
| Cannot read a file outside its copy | scripted | scripted | scripted | scripted |
| Hostile project starts and plants nothing | scripted | scripted | scripted | scripted |
| Crash, nonsense, endless output, no capacity | stand-in | - | - | - |
| **The tool uses HIVE over MCP** | | | | |
| Finds the tools and creates a mission | scripted | scripted | scripted | scripted |
| A real model decides by itself to use HIVE | not tested | not tested | not tested | not tested |
| **With the owner's account** | | | | |
| Arguments, files and limits of this mode | scripted, decoy home | scripted, decoy home | scripted, decoy home | scripted, decoy home |
| A real login and the maker's model | **not tested** | **not tested** | **not tested** | **not tested** |
| Renewing a login during a run | **not tested** | **not tested** | not possible, by design | **not tested** |

What keeps the tool in its place:

| | Claude Code | Codex | Pi | OpenCode |
| --- | --- | --- | --- | --- |
| Own limits of the tool | yes | yes, a sandbox | none | yes |
| HIVE's macOS sandbox around it | yes | no, two cannot be nested | yes | yes |
| Runs on systems without that sandbox | no | yes, not tested | no | no |

A small local model is a weak programmer. The live results say that the connection works. They say nothing about how good the tools are with their own models. The first live run was before the sandbox was tightened, the second after it. In the second, the described change took Claude Code 4 minutes, Codex 8 minutes and two runs, Pi 2 minutes and OpenCode 4 minutes. [The laboratory](laboratory.md) has the numbers of the harder task.

You can repeat all of this: `npm run test:tools` for the scripted part, `node test/model/tools.ts` for the live part, `npm test` for the stand-in.

**Not connected:** Gemini CLI, Aider, goose, Cline, Qwen Code, Crush and Amp. Any program that can start an MCP server can still use HIVE. To add an adapter, see the [guide](adapters.md).

## Use a tool in a mission

1. Open **Settings**, "Coding tools". HIVE shows which tools it found. It never installs one, never signs in and never changes the settings of a tool.
2. Switch a tool on and choose its model: **the model of HIVE** (a server on this computer, no account) or **the account that you set up in the tool**. Runs with an account count against your plan there, or are billed. HIVE cannot see how much is left, and never changes from one to the other by itself.
3. Open **New mission** and choose "Change a project" or "Review a project". Name the folder, the tools and, for a change, the test command.
4. Read the plan and agree to each permission. A tool with an account has to be allowed anew for every mission.

A change goes through these steps: run your tests before any change, let one to three tools propose a change, try each one in a fresh copy with your tests, pick one by fixed rules, let another tool or model read it if you like, and write a report. A change that fails the tests goes back to its author once.

You get a patch. HIVE never applies it. The report has the command:

```sh
git apply --check hive-0123abcd.patch   # looks whether it fits
git apply hive-0123abcd.patch
```

"Tested" means that your own test command passed with the change. That shows what the tests cover and no more.

## Limits

One tool runs at a time ("Tool runs at the same time" in Settings allows up to three), a mission may use six runs, and a run ends after its time limit. When memory or the processor is under pressure, new runs wait. These limits exist because each tool is a large program of its own. A thousand agents still share them.

[Security](security.md) explains the copy, the sandbox and what a tool can see.
