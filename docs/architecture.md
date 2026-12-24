# Architecture

```
Browser (Preact, Canvas 2D)          Command line, MCP server, other programs
   |  JSON API and one event stream       |  /api/v1, client key: may ask, not start
   |  access key in a header              |
Local server, 127.0.0.1 only (node:http)
   |
Engine: missions, scheduler, budgets, recovery
   |-- Tool pool (worker threads)
   |-- Provider (Ollama, OpenAI-compatible, scripted)
   |-- Coding tools (one process each, private copy, sandbox)
   |-- Governor (load and memory pressure)
   |
SQLite (node:sqlite, WAL): state, results, journal
```

One Node process runs everything. The server has no dependencies outside Node. TypeScript runs directly, without a build step. Only the web page is bundled, with esbuild, at start.

| Place | Content |
| --- | --- |
| `src/shared` | Types, roles, names and random numbers, used by server and page |
| `src/server/engine.ts` | Scheduler and life of missions |
| `src/server/plans.ts`, `graph.ts` | Strategies and validation of plans |
| `src/server/check.ts`, `deliverable.ts` | Checks, outcomes, evidence record |
| `src/server/lab.ts` | Experiments |
| `src/server/http.ts` | API, event stream and page |
| `src/tools` | Built-in tools and their worker threads |
| `src/providers` | Connections to models |
| `src/harness` | Coding tools: one adapter each, the common runner, the private copy and the sandbox |
| `src/server/outside.ts` | The interface for other programs |
| `src/cli.ts`, `src/mcp.ts` | Command line and MCP server. Both are ordinary clients of the interface |
| `web/colony` | World, characters, stage: all pixel art is drawn by code |
| `web/views` | The pages |
| `site` | The public website, built from the village of the app |

## The journal comes first

Each change of state and its event are written in the same transaction. A database trigger refuses changes to events. They disappear only when you delete their mission. The page loads a snapshot and then follows the stream of events. The colony is a picture of these events and has no way to influence the engine. Replay feeds the same picture from the journal.

## Models have no hands

A model receives text and returns text. It has no tools and cannot create tasks, ask for permissions or approve anything. One attempt of a task makes one model call. Plans drafted by a model pass a strict schema with only text fields, dependencies and three allowed roles, and you review them before they start. The exact numbers, tables, quotes and evidence records are made by code.

## Coding tools have hands, but only in a copy

A coding tool can read and change files. It gets a private copy, a time limit and a sandbox, and what comes back is text and a patch. The engine treats it like any other executor: a task has a lease, an attempt, a budget and a recorded result. The scheduler does not know which tool it is. [Security](security.md) and the [adapter guide](adapters.md) say more.

HIVE remembers the process and the folder of each run in the database. After a crash it ends the process, if it is still the same one, and deletes the folder.

## FORGE

HIVE does not use FORGE and does not need it. Its source was read, not changed. Its job queue serves single runs, while HIVE needs dependency graphs, leases and budgets per mission, so HIVE has its own small engine. One lesson was taken over: the access key travels in a header and not in a cookie, because browsers share cookies between all ports of a computer.
