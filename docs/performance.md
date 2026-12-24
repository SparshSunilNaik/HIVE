# Performance

Measured by `npm run bench -- --save` on 2026-12-24. The browser was a headless Chromium at 1470 by 830 points with two pixels per point.

| Measurement | Result |
| --- | --- |
| Computer | Apple M4, 10 cores, 24 GB, Node 26.15.1 |
| Scheduler, 48 agents, 1500 empty tasks, 6 workers | 3,851 tasks and 23,114 journal entries a second |
| Scheduler, 1000 agents, 1500 empty tasks, 16 workers | 3,669 tasks and 22,024 journal entries a second |
| Overhead per 50 ms task, 6 workers | 2.0 ms median, 5.0 ms at the 95th percentile |
| Use of the workers | 94% of the possible maximum |
| Start until the first answer | 110 ms |
| Server at rest, 48 agents | 0.0% of one processor core, 112 MB |
| From a killed process to running tasks again | 133 ms |
| Colony with 48 agents during a rush | 60 frames a second, 0.2 ms to draw one, 0.7 ms for the slowest, page ready after 210 ms |
| Colony with 1000 agents during a rush | 60 frames a second, 6.7 ms to draw one, 10 ms for the slowest, page ready after 212 ms |
| Colony with 2000 agents during a rush | 60 frames a second, 7.6 ms to draw one, 9.8 ms for the slowest, page ready after 217 ms |

The server figures come from scripted tasks, so they show the cost of HIVE itself. The speed of a language model is a matter of your model and your computer.
