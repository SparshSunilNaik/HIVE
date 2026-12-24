# Laboratory and simulation

## Does a swarm help?

The laboratory compares one agent with several under the same conditions and shows results that do not favour the swarm just as clearly. Experiments run in a separate engine in memory. Your colony and your journal stay as they are.

![Laboratory](images/11-laboratory.jpg)

These results are from an Apple M4 with 10 cores and 24 GB, on 24 December 2026. The first two tables show the median of three runs.

**Does a larger colony work faster?** 60 scripted pieces of work.

| | Workers | Time |
| --- | --- | --- |
| 1 agent | 1 | 3.93 s |
| 8 agents | 3 | 1.49 s |
| 24 agents | 6 | 1.15 s |
| 300 agents | 6 | 1.08 s |

Workers make the difference. From 24 to 300 agents almost nothing changes.

**Does dividing real work help?** Counting the primes below 6,000,000.

| | Workers | Time |
| --- | --- | --- |
| Not divided | 1 | 506 ms |
| 1 agent, 24 parts | 1 | 489 ms |
| 8 agents | 3 | 199 ms |
| 24 agents | 6 | 145 ms |
| 300 agents | 6 | 142 ms |

**Do competing agents find better answers?** Ten packing problems with known best answers, one run.

| | Best answer found |
| --- | --- |
| One simple method | 4 of 10 |
| Two methods | 4 of 10 |
| Three methods | 8 of 10 |
| One exact method | 10 of 10 |

Competition helps when no exact method exists. Where one exists, it beats the team.

**Does a swarm read better than one model call?** Five questions about two short documents with `qwen3:4b`, one run.

| | Correct | Compared with one call |
| --- | --- | --- |
| One model call | 5 of 5 | |
| One agent, in steps | 5 of 5 | |
| Small swarm | 5 of 5 | 4.6 times the tokens, 6.6 times the time |

For short texts the swarm was not better. What it adds is that code checked every quote. Five questions and one run are too few for general claims.

## Simulation

The two demo missions run scripted tasks through the real scheduler: real queues, leases, retries, messages and recovery. Their texts, durations, crashes and stalls are written in advance. They are labelled "Simulation" in the colony, in the lists, in the result and in every export, and their outcome is always "Simulated".
