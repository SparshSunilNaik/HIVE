# Laboratory and simulation

## Does a swarm help?

The laboratory compares one agent with several under the same conditions and shows results that do not favour the swarm just as clearly. Experiments run in a separate engine in memory. Your colony and your journal stay as they are.

![Laboratory](images/11-laboratory.jpg)

These results are from an Apple M4 with 10 cores and 24 GB, on 24 December 2026. Times are the median of three runs unless a table says otherwise. The exact numbers are in [`site/results.json`](../site/results.json), which `node scripts/lab-results.ts` writes.

**Does a larger colony work faster?** 60 scripted pieces of work.

| | Workers | Time |
| --- | --- | --- |
| 1 agent | 1 | 6.54 s |
| 8 agents | 3 | 2.37 s |
| 24 agents | 6 | 1.24 s |
| 300 agents | 6 | 1.22 s |

Workers make the difference. From 24 to 300 agents almost nothing changes.

**Does dividing real work help?** Counting the primes below 6,000,000.

| | Workers | Time |
| --- | --- | --- |
| Not divided | 1 | 518 ms |
| 1 agent, 24 parts | 1 | 505 ms |
| 8 agents | 3 | 204 ms |
| 24 agents | 6 | 142 ms |
| 300 agents | 6 | 144 ms |

**Do competing agents find better answers?** Ten packing problems with known best answers, one run.

| | Best answer found |
| --- | --- |
| One simple method | 4 of 10 |
| Two methods | 4 of 10 |
| Three methods | 8 of 10 |
| One exact method | 10 of 10 |

Competition helps when no exact method exists. Where one exists, it beats the team.

**What do crashes cost?** The same scripted work, with workers that crash on purpose. Median of three runs.

| | Time | Retries in three runs |
| --- | --- | --- |
| No crashes | 0.71 s | 0 |
| A tenth of the tasks crashes once | 1.07 s | 15 |
| A third crashes once | 1.24 s | 42 |
| A third crashes twice | 2.20 s | 84 |

Every mission was still completed. The price is time.

**Does a swarm read better than one model call?** Five questions about two short documents with `qwen3:4b`, three runs, so 15 answers each. No other tests or experiments ran, only the usual open programs (load 1.3 on 10 cores at the start).

| | Correct | Time for five questions | Fastest and slowest run | Tokens compared with one call |
| --- | --- | --- | --- | --- |
| One model call | 15 of 15 | 29 s | 20 to 30 s | |
| One agent, in steps | 14 of 15 | 1 min 44 s | 1 min 30 s to 1 min 48 s | 3.4 times |
| Small swarm | 15 of 15 | 3 min 6 s | 2 min 57 s to 4 min 4 s | 4.9 times |

For short texts the swarm was not better, and it took 6.4 times as long. What it adds is that code checked every quote. Five questions and one small model are too few for general claims.

**Which coding tool repairs a small mistake?** The sample project has one failing test, and the tool must find the mistake itself. `qwen3:4b`, one attempt per tool, at most 3 runs in 15 minutes.

| | Solved | Runs | Time |
| --- | --- | --- | --- |
| Claude Code | no | 2 | 15 min, stopped by the limit |
| Codex | no | 3 | 12 min |
| Pi | no | 2 | 15 min, stopped by the limit |
| OpenCode | no | 2 | 15 min, stopped by the limit |

No tool succeeded. The small model often thought for three to five minutes before a single step. When the task said exactly what to change, the result was different: see [integrations](integrations.md). So a model of this size can carry out a described change, but does not find a mistake by itself in this time. This says nothing about the tools with stronger models.

## Simulation

The two demo missions run scripted tasks through the real scheduler: real queues, leases, retries, messages and recovery. Their texts, durations, crashes and stalls are written in advance. They are labelled "Simulation" in the colony, in the lists, in the result and in every export, and their outcome is always "Simulated".
