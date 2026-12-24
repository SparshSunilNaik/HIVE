# Troubleshooting

**"The gate is closed".** The page has no access key. Run `npm run open`. If you think that somebody else has the key: `npm stop`, `node src/cli.ts new-key`, `npm start`.

**The port is in use.** `HIVE_PORT=4484 npm start`. Use the same variable for the other commands only if HIVE is not running: they find a running HIVE by themselves.

**HIVE does not start.** The last lines are in `data/hive.log`.

**No model is found.** Start Ollama, check `ollama list`, then choose "Check again" in Settings. Demos and the missions marked "Ordinary code" work without a model.

**A mission is paused and I did not do it.** The reason is at the top of the mission: a limit was reached, or the model server was not available. Raise the limit under Budget, or start the model server, then resume.

**Tasks wait although workers are free.** Look at the notice in the colony. The usual reasons are one model slot, pressure on the computer, or an emergency stop.

**The model is slow.** This is normal for a first call, while the model loads. A smaller model or a shorter context in Settings helps. More agents do not.

**The village does not move.** Your system asks for reduced motion, or animation is off in Settings. HIVE follows the system setting first.

**The page looks odd after an update.** Reload it. If HIVE was running during the update: `npm stop`, then `npm start`.
