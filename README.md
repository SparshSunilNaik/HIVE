# HIVE

**Little minds. Big ideas.**

Meet a little colony of AI agents working together to solve big problems. You give it one objective. It becomes a plan of small tasks, and agents carry them out, pass on the results and check each other. You watch it happen in a pixel-art village in your browser.

**[Visit the village](https://sparshsunilnaik.github.io/HIVE/)** and watch a recorded mission, without installing anything.

![The colony during a mission](docs/images/03-active-mission.jpg)

HIVE runs on your computer. It needs no account, no cloud service and no API key. Version 1.0.0 is young software that was tested on one Mac, and no outside specialist has checked its security. Please read [what it cannot do yet](docs/limitations.md) before you rely on it.

## Quick start

You need [Node.js](https://nodejs.org) 22.18 or newer. Development and testing used Node 26 on macOS.

```sh
git clone https://github.com/SparshSunilNaik/HIVE.git
cd HIVE
npm install
npm start
```

`npm start` starts HIVE in the background and opens the colony in your default browser. Choose **Watch the demo** to see a complete mission in under a minute. The demo is scripted, needs no model, and is labelled "Simulation" everywhere.

| Command | What it does |
| --- | --- |
| `npm start` | Starts HIVE and opens it. If it runs already, only opens it. |
| `npm stop` | Stops it. Unfinished missions continue at the next start. |
| `npm run status` | Shows the address, the workers and the active missions. |
| `npm run open` | Opens the page again, with your access key. |
| `./hive doctor` | Checks your computer and says what is missing. |

HIVE listens at `http://127.0.0.1:4483`. To use another port: `HIVE_PORT=4484 npm start`.

### Work with a real model

Install [Ollama](https://ollama.com), start it, and install a chat model, for example `ollama pull qwen3:4b`. HIVE finds installed models by itself and never downloads one. [More about models](docs/models.md).

### Work with coding tools

HIVE can hand tasks to Claude Code, Codex, Pi and OpenCode. A tool changes a private copy of your project, your tests decide, and you get a patch. Your project stays as it is. The tools can also use HIVE, over MCP. Everything is off until you switch it on. [What was tested, and what was not](docs/integrations.md).

## Agents, workers and model slots

These three numbers are always shown side by side, because they mean different things.

- An **agent** is a role with a name, a face and a history. A colony can have 48 or 2,000 of them. An agent without a task uses no processor time and no model.
- A **worker** is a task that is running right now. The default limit is 6.
- A **model slot** is one request that a language model is answering right now. The default is 1, because a local model needs most of a laptop's memory and speed.

A thousand agents with one model slot still make one model call at a time. More agents make the village livelier, not faster. The laboratory lets you measure this yourself.

## What is real and what is simulated

| Label | Who does the work |
| --- | --- |
| **Simulation** | Nobody. Results are scripted. Scheduling, retries, crashes and recovery are real. |
| **Ordinary code** | Built-in tools: tables, packing problems, folder surveys. Exact. Where a second calculation or a rule can confirm the result, code does that, and the result says so. |
| **Live model** | A language model or a coding tool, with checks by code where code can check. |

Agents at work, letters, clocks and check marks come from recorded events. Strolls in the courtyard, the ducks and the cat are decoration. A mission never gets a percentage for quality. It says what was checked: verified by code, tested with your command, evidence checked, reviewed by a model, not verified, or disputed.

## Pictures

| | |
| --- | --- |
| ![First visit](docs/images/01-first-run.jpg) First visit | ![Agent inspector](docs/images/04-agent-inspector.jpg) An agent at work |
| ![Plan and permissions](docs/images/06c-review.jpg) Review the plan before anything starts | ![Result](docs/images/08-result.jpg) A result |
| ![Laboratory](docs/images/11-laboratory.jpg) The laboratory | ![A thousand agents](docs/images/13-large-colony.jpg) A thousand agents |
| ![Coding tools](docs/images/18-coding-tools.jpg) Coding tools, off until you switch them on | ![Coding agent](docs/images/20-coding-agent.jpg) An agent with a coding tool |
| ![Night](docs/images/12-night.jpg) Night | ![Characters](docs/images/characters.png) The ten roles |

## Documentation

- [Missions: create, review, run, read](docs/missions.md)
- [Agents and roles](docs/roles.md)
- [Models](docs/models.md)
- [Coding tools: what works with what](docs/integrations.md)
- [HIVE for other programs: command line, MCP, HTTP](docs/interface.md)
- [Add a coding tool](docs/adapters.md)
- [Scheduler and resources](docs/scheduler.md)
- [Laboratory and simulation](docs/laboratory.md)
- [Architecture](docs/architecture.md)
- [Security](docs/security.md)
- [Backup and recovery](docs/backup.md)
- [Performance](docs/performance.md)
- [How the colony was designed](docs/design.md)
- [Known limitations](docs/limitations.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Tests](docs/testing.md)
- [How the website is made](docs/website.md)
- [What is new](docs/release/1.0.0.md)
- [The owner's criteria, with evidence](docs/release/acceptance.md)
- [Faults found and fixed](docs/release/findings.md)
- [Progress and decisions](docs/PROGRESS.md)

## Development

```sh
npm run check        # types, unit tests and browser tests, about a minute
npm run test:tools   # your installed coding tools with scripted answers, free of charge
npm run bench        # measurements, about a minute
npm run site         # the public website, on your computer
```

The browser tests need Chromium once: `npx playwright install chromium`. Everything runs locally. This repository has no workflows, and GitHub Actions is turned off.

Would you like to help? Start with [CONTRIBUTING.md](CONTRIBUTING.md). Found a security problem? See [SECURITY.md](SECURITY.md).

## State of the project

HIVE 1.0.0 is complete and in maintenance. Faults and security problems get fixed. No larger features are planned.

## License

Copyright 2026 Sparsh Sunil Naik. HIVE comes under the [Apache License 2.0](LICENSE): you may use, change and share it, also in products, if you keep the notices and mark your changes. It comes without any warranty. [Parts of others and their licenses](THIRD-PARTY.md).
