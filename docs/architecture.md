# Architecture

```
Browser (Preact, Canvas 2D)
   |  JSON API and one event stream, access key in a header
Local server, 127.0.0.1 only (node:http)
   |
Engine: missions, scheduler, budgets, recovery
   |-- Tool pool (worker threads)
   |-- Provider (Ollama, OpenAI-compatible, scripted)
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
| `web/colony` | World, characters, stage: all pixel art is drawn by code |
| `web/views` | The pages |

## The journal comes first

Each change of state and its event are written in the same transaction. A database trigger refuses changes to events. They disappear only when you delete their mission. The page loads a snapshot and then follows the stream of events. The colony is a picture of these events and has no way to influence the engine. Replay feeds the same picture from the journal.

## Models have no hands

A model receives text and returns text. It has no tools and cannot create tasks, ask for permissions or approve anything. One attempt of a task makes one model call. Plans drafted by a model pass a strict schema with only text fields, dependencies and three allowed roles, and you review them before they start. The exact numbers, tables, quotes and evidence records are made by code.

## FORGE

HIVE does not use FORGE and does not need it. Its source was read, not changed. Its job queue serves single runs, while HIVE needs dependency graphs, leases and budgets per mission, so HIVE has its own small engine. One lesson was taken over: the access key travels in a header and not in a cookie, because browsers share cookies between all ports of a computer.
