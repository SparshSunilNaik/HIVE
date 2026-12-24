// Runs a mission until the test kills this process.
import { Db } from '../../src/server/db.ts';
import { Engine } from '../../src/server/engine.ts';
import { fileTask, launch, simTask } from './helpers.ts';

const engine = new Engine(new Db(process.argv[2]!));
engine.saveSettings({ ...engine.settings, pauseOnPressure: false, maxWorkers: 4 });
const keys = Array.from({ length: 40 }, (_, i) => `t${i}`);
const m = launch(engine, [...keys.map((k) => simTask(k, [], {}, 25)), fileTask(keys)]);
console.log(m.id);
