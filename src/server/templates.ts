import type { MissionInput, TemplateInfo } from '../shared/contracts.ts';
import { rng } from '../shared/random.ts';

const doc = (name: string, text: string): MissionInput => ({ name, mediaType: 'text/plain', text: text.trim() });

const HARBOUR = doc('harbour-report.txt', `
Harbour lighting trial, final report

The trial replaced 48 sodium lamps on the north quay with LED lamps between March and August. Energy use on the quay fell from 9,400 kWh a month to 3,900 kWh a month. The harbour office measured the average brightness on the walkway at 21 lux, up from 14 lux before the trial.

Two of the 48 new lamps failed during the six months, both after the storm on 12 June. The supplier replaced them under warranty within nine days. No sodium lamps were left in place as a comparison, so the report cannot rule out that lower ship traffic also reduced energy use. Ship traffic was 11 percent lower than in the same months of the year before.

Night crews were asked for their opinion in July. Of 35 workers, 27 said that they could see trip hazards better. Four complained about glare near the ferry ramp. The office then tilted the six lamps nearest to the ramp, and received no further complaints.
`);

const COUNCIL = doc('council-letter.txt', `
Letter from the residents' association to the harbour office

We welcome the plan to renew the lighting on the south quay, but we ask the office to learn from the north quay. People who live opposite the quay report that the new light is much whiter than before, and that it reaches bedroom windows on the second floor. We counted 19 households that have bought blackout curtains since April.

We do not oppose LED lamps. We ask for a warmer colour, for shields on the side that faces the houses, and for dimming between midnight and five in the morning. The ferry does not run in those hours.

We would also like to see the full cost. The figure of 62,000 euros in the newspaper appears to leave out the new wiring.
`);

const TABLE: MissionInput = (() => {
  const random = rng(4483);
  const stalls = ['Soup', 'Chestnuts', 'Honey cake', 'Apple juice'];
  const rows = Array.from({ length: 240 }, (_, i) => {
    const stall = stalls[Math.floor(random() * 4)]!;
    const cups = 5 + Math.floor(random() * 90);
    return [`2026-12-${String(1 + (i % 24)).padStart(2, '0')}`, stall, random() < 0.04 ? '' : cups, (cups * (1.5 + random() * 2)).toFixed(2), random() < 0.08 ? '' : Math.round(-4 + random() * 14)].join(',');
  });
  return { name: 'market-stalls.csv', mediaType: 'text/csv', text: `day,stall,sold,income,temperature\n${rows.join('\n')}\n` };
})();

const WAGON: MissionInput = {
  name: 'wagon.json', mediaType: 'application/json',
  text: JSON.stringify({ capacity: 120, items: [
    ['tent', 32, 70], ['lantern crate', 12, 38], ['soup pot', 18, 44], ['blankets', 22, 52], ['tool chest', 27, 49], ['rope', 7, 18], ['first aid box', 5, 40],
    ['firewood', 38, 45], ['folding table', 24, 33], ['fiddle', 4, 15], ['water barrel', 41, 80], ['map case', 3, 12], ['honey jars', 14, 37], ['spare wheel', 29, 41], ['telescope', 9, 21], ['kite', 2, 5],
  ].map(([name, weight, value]) => ({ name, weight, value })) }, null, 2),
};

export const TEMPLATES: TemplateInfo[] = [
  { id: 'demo-festival', demo: true, title: 'The lantern festival', mode: 'simulation', strategy: 'planner_executor_verifier', needs: 'nothing', sampleInputs: [],
    summary: 'Watch the colony plan a winter festival, with one mistake to fix and one crash to recover from. About a minute.',
    objective: 'Plan a lantern festival for 300 guests on the longest night of the year.' },
  { id: 'demo-rush', demo: true, title: 'Rush day at the archive', mode: 'simulation', strategy: 'hierarchical', needs: 'nothing', sampleInputs: [],
    summary: 'About a hundred small tasks at once: queues, retries, a stalled worker and simulated pressure.',
    objective: 'Sort 96 parcels onto the right shelves and write a catalogue.' },
  { id: 'packing', title: 'Find the best way to pack', mode: 'deterministic', strategy: 'competing', needs: 'json', sampleInputs: [WAGON],
    summary: 'Four methods compete on a weight limit. A verifier recomputes every solution.',
    objective: 'Choose the most valuable load that stays within the weight limit.' },
  { id: 'table', title: 'Summarise a table', mode: 'deterministic', strategy: 'map_reduce', needs: 'csv', sampleInputs: [TABLE],
    summary: 'Agents measure a CSV file in parts, and a second calculation checks the totals.',
    objective: 'Summarise this table and point out missing data.' },
  { id: 'folder', title: 'Survey a project folder', mode: 'deterministic', strategy: 'map_reduce', needs: 'folder', sampleInputs: [],
    summary: 'Counts files, lines, languages and open notes in one folder that you choose. Read only.',
    objective: 'Survey this project folder.' },
  { id: 'change', title: 'Change a project', mode: 'live', strategy: 'competing', needs: 'folder', sampleInputs: [], tools: true,
    summary: 'Coding tools such as Claude Code or Codex work on private copies. HIVE tests every change and hands you the best patch.',
    objective: '' },
  { id: 'inspect', title: 'Review a project', mode: 'live', strategy: 'map_reduce', needs: 'folder', sampleInputs: [], tools: true,
    summary: 'Coding tools read a private copy and report problems. HIVE looks up every line that they quote.',
    objective: 'Review this project and report the problems that matter most.' },
  { id: 'documents', title: 'Answer from documents', mode: 'live', strategy: 'map_reduce', needs: 'text', sampleInputs: [HARBOUR, COUNCIL],
    summary: 'Agents read your documents and answer with quotes that code has checked.',
    objective: 'What did the lighting trial achieve, and what should change before the south quay is renewed?' },
  { id: 'compare', title: 'Compare approaches', mode: 'live', strategy: 'competing', needs: 'objective', sampleInputs: [],
    summary: 'Three agents each propose an answer, then a critic compares them.',
    objective: 'Compare ways to keep a shared team calendar accurate when people forget to update it.' },
  { id: 'question', title: 'Plan and solve', mode: 'live', strategy: 'planner_executor_verifier', needs: 'objective', sampleInputs: [],
    summary: 'A model drafts the plan. You review it before any agent starts, and every step is checked.',
    objective: 'Design a simple weekly routine that helps a four-person team keep its documentation up to date, and list how to tell whether it works.' },
];
