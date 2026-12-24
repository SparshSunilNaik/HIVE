import type { RoleId, SimSpec, TaskSpec } from '../shared/contracts.ts';
import { rng } from '../shared/random.ts';

/**
 * Demonstrations. Every result and duration here is scripted. The scheduler, retries, messages,
 * artifacts and journal are the real ones.
 */
const sim = (key: string, title: string, role: RoleId, dependsOn: string[], ms: number, output: string, extra: Partial<SimSpec> = {}, spec: Partial<TaskSpec> = {}): TaskSpec => ({
  key, title, role, dependsOn, description: title, executor: 'simulated', output: 'text', expected: 'A scripted result', checks: [],
  priority: 5, maxAttempts: 3, timeoutMs: 60_000, sim: { ms, output, ...extra }, ...spec,
});

const fileTask = (dependsOn: string[]): TaskSpec => ({
  key: 'file', title: 'File the festival plan', role: 'archivist', description: 'Add the record of what was checked, then store the finished document.', dependsOn,
  executor: 'system', output: 'text', expected: 'The final document with its record', checks: [{ kind: 'min_chars', value: 1 }], priority: 9, maxAttempts: 2, timeoutMs: 15_000,
});

export function festival(): TaskSpec[] {
  return [
    sim('brief', 'Read the festival brief', 'coordinator', [], 2600, 'The village wants a lantern festival for 300 guests on the longest night: safe, warm, on budget, and finished by ten.'),
    sim('outline', 'Outline the plan', 'planner', ['brief'], 3200, 'Four questions to answer: where, when, what to eat, and how to light it.'),
    sim('site', 'Look into possible sites', 'researcher', ['outline'], 5200, 'The mill pond holds 350 people and has two exits. The square holds 220. The orchard has no lighting.'),
    sim('weather', 'Read the weather records', 'researcher', ['outline'], 4600, 'Over ten years the longest night was dry seven times. The coldest reading was 2 degrees below zero.'),
    sim('food', 'Ask what the stalls can offer', 'researcher', ['outline'], 5000, 'Four stalls can come: soup, chestnuts, honey cake and hot apple juice. Each serves about 90 people an hour.'),
    sim('lights', 'Compare kinds of lantern', 'researcher', ['outline'], 5600, 'Paper lanterns with LED candles cost 3 coins and last eight hours. Real candles cost 1 coin but need watching.'),
    sim('history', 'Find notes from earlier festivals', 'researcher', ['outline'], 4200, 'Last year the queue at the soup stall reached 25 minutes. Children loved the floating lanterns.'),
    sim('crowd', 'Work out how people will move', 'analyst', ['site', 'history'], 5200, 'A one-way loop around the pond avoids the narrow bridge. Two entrances keep the wait under four minutes.'),
    sim('budget', 'Add up the costs', 'analyst', ['food', 'lights'], 5600, 'Lanterns 900, stalls 400, blankets 250, music 200. Total 1,750 of 2,000 coins.', { failures: ['bad_output'] }),
    sim('risk', 'List what could go wrong', 'analyst', ['weather', 'lights', 'site'], 4800, 'Ice on the pond path, rain, and children near the water. Each has a remedy that costs under 60 coins.'),
    sim('timing', 'Plan the evening', 'analyst', ['history', 'food'], 4300, 'Gates at five, lantern walk at half past six, music until nine, everything packed away by ten.'),
    sim('map', 'Draw the site map', 'developer', ['crowd', 'risk'], 6000, 'A loop of 40 lantern posts. Stalls on the south side, a rope along the water, first aid at the mill.'),
    sim('floating', 'Design the floating lanterns', 'developer', ['lights', 'risk'], 6400, 'A cork base with an LED candle, tied to a line so that every lantern comes back out of the pond.', { failures: ['crash'] }),
    sim('queue', 'Design the food queues', 'developer', ['food', 'crowd'], 5400, 'Two lines for each stall and a second soup pot. The expected wait falls from 25 to 9 minutes.'),
    sim('signs', 'Make the signs', 'developer', ['crowd', 'timing'], 4600, 'Twelve signs with pictures, readable from ten steps away, with a glow strip for the dark.'),
    sim('plan-b', 'Prepare a plan for rain', 'developer', ['risk', 'site'], 5000, 'The mill hall holds 180, so guests come in two shifts. The decision falls at three in the afternoon.'),
    sim('check-map', 'Check the map against the safety rules', 'verifier', ['map', 'floating'], 4800, 'Two exits, lit paths, and a rope along the water: all present in the script.', { verdict: 'pass' }, { priority: 6 }),
    sim('check-budget', 'Recount the budget', 'verifier', ['budget'], 3900, 'The scripted costs add up to 1,750 coins.', { verdict: 'pass' }, { priority: 6 }),
    sim('check-queue', 'Check the queue numbers', 'verifier', ['queue'], 4100, '300 guests, eight lines and 90 people an hour for each stall fit the scripted wait.', { verdict: 'pass' }, { priority: 6 }),
    sim('challenge', 'Question the evening plan', 'critic', ['timing', 'plan-b', 'signs'], 5200, 'Small children tire by seven. Move the lantern walk to six, and keep one quiet corner.', { verdict: 'pass' }, { priority: 6 }),
    sim('programme', 'Write the programme', 'synthesizer', ['check-map', 'check-queue', 'challenge', 'timing'], 5400, 'Five: gates and soup. Six: the lantern walk. Seven: floating lanterns. Until nine: music and honey cake.', {}, { priority: 7 }),
    sim('write', 'Write the festival plan', 'synthesizer', ['programme', 'check-budget', 'plan-b'], 6000,
      `## The longest night, at the mill pond\n\nThe festival takes place around the mill pond, with room for 350 people and two exits.\n\n**The evening**\n\n- Five o'clock: the gates open and the soup is hot\n- Six o'clock: the lantern walk, early enough for small children\n- Seven o'clock: floating lanterns on the pond, each tied to a line\n- Until nine: music, chestnuts and honey cake\n- Ten o'clock: everything is packed away\n\n**What it costs**\n\n1,750 of 2,000 coins. The remaining 250 cover ice, rain and one more pot of soup.\n\n**If it rains**\n\nThe decision falls at three in the afternoon. Guests then visit the mill hall in two shifts.`, {}, { priority: 8 }),
    sim('last-look', 'Take a last look', 'verifier', ['write'], 3600, 'The plan names a place, a time, a cost and a remedy for rain.', { verdict: 'pass' }, { priority: 8 }),
    fileTask(['write', 'last-look', 'check-map', 'check-budget', 'check-queue']),
  ];
}

const SHELVES = ['maps', 'letters', 'recipes', 'star charts', 'seed lists', 'songs', 'ship logs', 'riddles', 'weather notes', 'blueprints', 'field notes', 'postcards'];

/** Many small tasks at once: shows queues, retries, a stalled worker and simulated resource pressure. */
export function rush(seed: number, parcels = 96): TaskSpec[] {
  const random = rng(seed);
  const tasks: TaskSpec[] = [sim('open', 'Open the crates', 'coordinator', [], 1500, `${parcels} parcels to sort.`)];
  const groups = Math.ceil(parcels / 12);
  for (let g = 0; g < groups; g++) {
    const shelf = SHELVES[g % SHELVES.length]!;
    const members: string[] = [];
    for (let i = 0; i < 12 && g * 12 + i < parcels; i++) {
      const n = g * 12 + i + 1;
      const role: RoleId = (['researcher', 'analyst', 'developer'] as const)[n % 3]!;
      const roll = random();
      members.push(`parcel-${n}`);
      tasks.push(sim(`parcel-${n}`, `Sort parcel ${n}: ${shelf}`, role, ['open'], Math.round(900 + random() * 2400), `Parcel ${n} belongs with the ${shelf}.`,
        roll < 0.07 ? { failures: ['crash'] } : roll < 0.11 ? { failures: ['bad_output'] } : roll < 0.13 ? { failures: ['stall'] } : {}, { priority: 4 }));
    }
    tasks.push(sim(`shelf-${g + 1}`, `Check the shelf of ${shelf}`, 'verifier', members, Math.round(1200 + random() * 1200), `All ${members.length} parcels are on the shelf of ${shelf}.`, { verdict: 'pass' }, { priority: 6 }));
  }
  const shelves = Array.from({ length: groups }, (_, g) => `shelf-${g + 1}`);
  tasks.push(
    sim('write', 'Write the catalogue', 'synthesizer', shelves, 3000, `## The catalogue\n\n${parcels} parcels are sorted onto ${groups} shelves.\n\n${Array.from({ length: groups }, (_, g) => `- ${SHELVES[g % SHELVES.length]}`).join('\n')}`, {}, { priority: 8 }),
    { ...fileTask(['write']), title: 'File the catalogue' });
  return tasks;
}
