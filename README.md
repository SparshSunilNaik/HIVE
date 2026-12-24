# HIVE

**Little minds. Big ideas.** You give a colony one objective. It becomes a plan of small tasks, and agents carry them out, pass on the results and check each other. You watch it happen in a pixel-art village in your browser.

![The colony during a mission](docs/images/03-active-mission.jpg)

HIVE runs on your computer. It needs no account, no cloud service and no API key. This is release candidate 0.9.0-rc.1.

## Quick start

You need [Node.js](https://nodejs.org) 22.18 or newer. Development and testing used Node 26 on macOS.

```sh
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

HIVE listens at `http://127.0.0.1:4483`. To use another port: `HIVE_PORT=4484 npm start`.

### Work with a real model

Install [Ollama](https://ollama.com), start it, and install a chat model, for example `ollama pull qwen3:4b`. HIVE finds installed models by itself and never downloads one. [More about models](docs/models.md).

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
| **Ordinary code** | Built-in tools: tables, packing problems, folder surveys. Exact, and checked by a second calculation. |
| **Live model** | A language model on your computer, with checks by code where code can check. |

Agents at work, letters, clocks and check marks come from recorded events. Strolls in the courtyard, the ducks and the cat are decoration. A mission never gets a percentage for quality. It says what was checked: verified by code, evidence checked, reviewed by a model, not verified, or disputed.

## Pictures

| | |
| --- | --- |
| ![First visit](docs/images/01-first-run.jpg) First visit | ![Agent inspector](docs/images/04-agent-inspector.jpg) An agent at work |
| ![Plan and permissions](docs/images/06c-review.jpg) Review the plan before anything starts | ![Result](docs/images/08-result.jpg) A result |
| ![Laboratory](docs/images/11-laboratory.jpg) The laboratory | ![A thousand agents](docs/images/13-large-colony.jpg) A thousand agents |
| ![Night](docs/images/12-night.jpg) Night | ![Characters](docs/images/characters.png) The ten roles |

## Documentation

- [Missions: create, review, run, read](docs/missions.md)
- [Agents and roles](docs/agents.md)
- [Models](docs/models.md)
- [Scheduler and resources](docs/scheduler.md)
- [Laboratory and simulation](docs/laboratory.md)
- [Architecture](docs/architecture.md)
- [Security](docs/security.md)
- [Backup and recovery](docs/backup.md)
- [Performance](docs/performance.md)
- [How the colony was designed](docs/design.md)
- [Known limitations](docs/limitations.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Progress and decisions](docs/PROGRESS.md)

## Development

```sh
npm run check        # types, unit tests and browser tests
npm run test:model   # one mission with your local model
npm run bench        # measurements, about a minute
npm run screenshots  # renews the pictures in docs/images
```

The browser tests need Chromium once: `npx playwright install chromium`. Everything runs locally. This repository has no workflows, and GitHub Actions is turned off.
