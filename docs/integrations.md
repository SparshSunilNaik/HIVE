# Coding tools

HIVE and coding tools can work together in two directions. Each works without the other.

- **HIVE hands work to a tool.** An agent gets a task such as "propose a change", and Claude Code, Codex, Pi or OpenCode carries it out in a private copy of your project.
- **A tool uses HIVE.** Claude Code and the others can plan missions in HIVE, follow them and read the results. You start them. See [HIVE for other programs](interface.md).

## Which tools

Checked on 24 December 2026, on macOS with an Apple M4.

| | Claude Code | Codex | Pi | OpenCode |
| --- | --- | --- | --- | --- |
| Made by | Anthropic | OpenAI | Earendil Works | Anomaly |
| License of the tool | Proprietary | Apache-2.0 | MIT | MIT |
| Tested version | 2.1.358 | 0.167.1 | 1.11.0 | 2.1.4 |
| **Status** | **Live verified, local model** | **Adapter live verified, repair failed** | **Live verified, local model** | **Live verified, local model** |
| Finds the installed program | yes | yes | yes | yes |
| Shows progress while it works | yes | yes | yes | yes |
| Stops with all its processes | tested | tested | tested | tested |
| Works on a copy only | HIVE's sandbox | its own sandbox | HIVE's sandbox | HIVE's sandbox |
| Runs without the macOS sandbox | no | yes, untested | no | no |
| Hands over | answer and patch | answer and patch | answer and patch | answer and patch |
| Reports tokens | yes | yes | yes | yes |
| Uses HIVE over MCP | tested | tested | tested | tested |
| Uses its own account | built, **not tested live** | built, **not tested live** | built, **not tested live** | built, **not tested live** |

What the words mean:

- **Live verified:** the real program, with a real language model on this computer, repaired a tiny project with one mistake, and its test passed afterwards. `test/model/tools.ts` repeats this.
- **Adapter live verified, repair failed:** the real program ran with the real model, reported, and stopped correctly. The model (`qwen3:4b`) found no correct change in three tries. A test with scripted model answers shows that the adapter hands over changes from Codex correctly.
- **Not tested live:** runs with an account would use up a subscription or cost money, so the owner has to decide about them. Their arguments are tested against a stand-in program.

A small local model is a weak programmer. The results say that the connection works. They say nothing about how good the tools are with their own models.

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
