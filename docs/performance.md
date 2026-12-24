# Performance

Measured by `npm run bench -- --save` on 2026-12-24. The browser was a headless Chromium at 1470 by 830 points with two pixels per point.

| Measurement | Result |
| --- | --- |
| Computer | Apple M4, 10 cores, 24 GB, Node 26.15.1 |
| Scheduler, 10 agents, 1500 empty tasks, 6 workers | 3,605 tasks and 21,637 journal entries a second |
| Scheduler, 48 agents, 1500 empty tasks, 6 workers | 3,670 tasks and 22,031 journal entries a second |
| Scheduler, 100 agents, 1500 empty tasks, 16 workers | 3,582 tasks and 21,503 journal entries a second |
| Scheduler, 500 agents, 1500 empty tasks, 16 workers | 3,547 tasks and 21,293 journal entries a second |
| Scheduler, 1000 agents, 1500 empty tasks, 16 workers | 3,443 tasks and 20,665 journal entries a second |
| Scheduler, 2000 agents, 1500 empty tasks, 16 workers | 3,322 tasks and 19,939 journal entries a second |
| Database, for each finished task | 2.8 KB, with 6.0 journal entries |
| Deleting a mission with 1000 tasks | 9.7 ms |
| Overhead per 50 ms task, 6 workers | 4.0 ms median, 6.0 ms at the 95th percentile |
| Use of the workers | 92% of the possible maximum |
| Coding tool, project of 20 files | 73 ms until the tool starts, 169 ms for a whole run with a stand-in that needs almost no time |
| Testing a change, project of 20 files | 116 ms for a fresh copy, the patch and an almost empty command |
| Coding tool, project of 2,000 files | 1005 ms until the tool starts, 1313 ms for a whole run with a stand-in that needs almost no time |
| Testing a change, project of 2,000 files | 1253 ms for a fresh copy, the patch and an almost empty command |
| Start until the first answer | 116 ms |
| Server at rest, 48 agents | 0.0% of one processor core, 114 MB |
| From a killed process to running tasks again | 131 ms |
| Colony with 48 agents during a rush | 60 frames a second, 15 ms to draw one, 16 ms for the slowest, page ready after 223 ms |
| Colony with 1000 agents during a rush | 54 frames a second, 6.2 ms to draw one, 8.6 ms for the slowest, page ready after 219 ms |
| Colony with 2000 agents during a rush | 51 frames a second, 7.6 ms to draw one, 9.7 ms for the slowest, page ready after 224 ms |

The server figures come from scripted tasks, so they show the cost of HIVE itself. The speed of a language model is a matter of your model and your computer. Figures vary by some percent from run to run.

Frames a second vary with the state of the graphics system. Earlier the same day the same code reached 60 with 1,000 and 2,000 agents. The older code, measured again right after the newer one, gave the same 50 to 54, so the difference came from the computer.

"Agents" are names and roles in the database. The number of workers decides how many tasks run at once, and that number, not the number of agents, decides the speed.

## Before

Version 0.9.0-rc.1 reached 3,851 tasks a second with 48 agents on the same computer, started in 110 ms and needed 112 MB. These older figures are here for comparison only.
