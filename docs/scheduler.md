# Scheduler and resources

## Life of a task

`pending` (waits for others), `ready` (in the queue), `running`, then `succeeded`. Side roads: `awaiting_approval`, `retry_wait`, `failed`, `blocked`, `cancelled`.

A task becomes ready when all tasks it depends on have succeeded. Plans with cycles, unknown dependencies or too many tasks are rejected before you see them.

## Who is next

Missions take turns by the number of tasks they have running, so a small mission is not starved by a large one. Within a mission the priority of a task decides, then its place in the plan. A task starts only when a worker is free, a model slot is free if it needs one, the budget allows it, and the computer is not under pressure.

## What is guaranteed

- **A task can run more than once.** After a crash, a stall or a rejected answer it runs again, by default up to three times.
- **A result is stored at most once.** Every attempt holds a lease. A late result from an old attempt is thrown away.
- **Finished work survives.** Results, events and states are written in one database transaction. After a restart, running missions continue and finished tasks do not run again. This is tested by killing the process.

Tasks only read or change a private copy, so running one again does no harm.

## Failures

Retries wait 0.5 s, 1 s, 2 s and so on, at most 15 s, with some variation. Retries prefer another agent. A model that is silent for two minutes counts as stalled. When the model server is not reachable the mission pauses, and no attempt is lost.

## Limits

| Limit | Default | Maximum |
| --- | --- | --- |
| Agents in the colony | 48 | 2,000 |
| Workers | 6 | 16 |
| Model slots | 1 | 4 |
| Coding tools at the same time | 1 | 3 |
| Runs of coding tools in a mission | 6 | 60 |
| Time for one run of a coding tool | 10 minutes | 30 minutes |
| Tasks in a mission | 60 | 2,000 |
| Model calls in a mission | 40 | your choice |
| Tokens in a mission | 120,000 | your choice |
| Working time of a mission | 30 minutes | your choice |
| Retries in a mission | 12 | your choice |

A mission checks its limits before a call. It reserves the tokens that the call may need, and pauses when they are not left. Working time counts only while at least one task of the mission runs: waiting for your approval or for free capacity costs nothing. When the time is up, running tasks stop and go back to the queue.

## Coding tools

A coding tool is a program of its own, with its own model calls, so it has its own slots and its own budget. HIVE cannot limit the tokens of a tool in advance. It counts what the tool reports and stops after the number of runs and the time limit. When the maker of a tool answers that the account has no capacity, the mission pauses. HIVE never changes to another account or a paid interface.

A run ends together with all processes that it started: first a polite signal, then a hard one. After a crash of HIVE, the next start ends what is left and deletes the private folder.

## Pressure

While work is running, HIVE looks at the processor load and, on macOS, at the memory pressure. New tasks wait while memory is short or when the processor stays above the limit (95% by default) for more than eight seconds. Running tasks finish. You can turn this off in Settings.

**Low power** allows two workers and one model call, unloads the model after each call, and calms the animation. The colony stops drawing when its tab is hidden.
