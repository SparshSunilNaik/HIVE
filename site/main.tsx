import { render } from 'preact';
import type { Agent, HiveEvent } from '../src/shared/contracts.ts';
import { DEPARTMENTS, ROLES } from '../src/shared/roles.ts';
import { Stage, type Pick } from '../web/colony/stage.ts';
import { apply, progress, worldFrom, type World } from '../web/state.ts';
import { store } from '../web/store.ts';
import { describe } from '../web/text.ts';
import { Markdown, Portrait } from '../web/ui.tsx';
import festival from './festival.json';

// The village and its recording. It runs only in this page: there is no server behind it, and no model.
const $ = <T extends HTMLElement>(q: string): T => document.querySelector<T>(q)!;
const events = festival.events as unknown as HiveEvent[];
const agents = festival.agents.map((a) => ({ ...a, customRole: null, completed: 0, failed: 0 })) as unknown as Agent[];
const start = (): World => worldFrom({ agents: agents.map((a) => ({ ...a })), missions: [{ id: festival.mission.id, title: festival.mission.title, state: 'planning' } as never], tasks: [] });
const still = matchMedia('(prefers-reduced-motion: reduce)');

/** Long pauses of the recording are shortened. */
const times: number[] = [];
events.forEach((e, i) => times.push(i ? times[i - 1]! + Math.min(1400, e.at - events[i - 1]!.at) : 600));

const canvas = $<HTMLCanvasElement>('.view canvas');
const view = $('.view');
const card = $('.card');
const play = $<HTMLButtonElement>('#play');
const seekBar = $<HTMLInputElement>('#seek');
const speedButton = $<HTMLButtonElement>('#speed');
const night = $<HTMLButtonElement>('#night');

let world = start();
let position = 0;
let clock = 0;
let speed = 1;
let playing = false;
let visible = false;
let chosen: Pick | null = null;

canvas.hidden = false;
canvas.tabIndex = 0;
canvas.setAttribute('role', 'application');
canvas.setAttribute('aria-label', 'The moving village. Arrow keys move the view, plus and minus zoom, zero shows everything.');
const stage = new Stage(canvas, { inPage: true, onPick: choose });
stage.settings = { time: 'day', animation: still.matches ? 'off' : 'full', bubbles: true, nameplates: false, sound: false };
(window as unknown as { hiveStage: Stage }).hiveStage = stage;
store.world = world;
stage.snap(world);
view.classList.add('live');

function report(): void {
  seekBar.value = String(position);
  const e = position ? events[position - 1]! : null;
  const p = progress(world, festival.mission.id);
  const text = e ? describe(e).text : 'The colony waits for an objective.';
  seekBar.setAttribute('aria-valuetext', `${text}. Step ${position} of ${events.length}`);
  $('#now').textContent = p.total ? `${text}. ${p.done} of ${p.total} tasks done.` : text;
  const over = position >= events.length;
  $('#outcome').hidden = !over;
  if (over) setPlaying(false);
  if (chosen) describePick();
}
function seek(n: number): void {
  world = start();
  store.world = world;
  for (let i = 0; i < n; i++) apply(world, events[i]!);
  position = n;
  clock = n ? times[n - 1]! : 0;
  stage.snap(world);
  report();
}
function setPlaying(v: boolean): void { playing = v; play.textContent = v ? 'Pause' : 'Play'; }

let before = 0;
function tick(now: number): void {
  const passed = Math.min(200, now - before);
  before = now;
  if (playing && visible && !document.hidden) {
    clock += passed * speed;
    const from = position;
    while (position < events.length && times[position]! <= clock) { const e = events[position++]!; apply(world, e); stage.show(e, world); }
    if (position !== from) report();
  }
  if (visible && playing) requestAnimationFrame(tick); else running = false;
}
let running = false;
const go = () => { if (!running && playing && visible) { running = true; before = performance.now(); requestAnimationFrame(tick); } };

/** What was chosen, in words from the recording. */
function describePick(): void {
  if (!chosen) { card.hidden = true; return; }
  card.hidden = false;
  const close = <button type="button" onClick={() => choose(null)}>Close</button>;
  if (chosen.kind === 'department') {
    const d = DEPARTMENTS[chosen.id as 'hall'];
    const here = [...world.tasks.values()].filter((t) => ROLES[t.role].department === d.id && t.state === 'running');
    render(<><b>{d.label}</b><p>{d.summary}</p><p>{here.length ? `Now: ${here.map((t) => t.title).slice(0, 2).join(', ')}.` : 'Nobody works here right now.'}</p>{close}</>, card);
    return;
  }
  const a = world.agents.get(chosen.id)!;
  const t = world.tasks.get(world.work.get(a.id) ?? '');
  const done = [...world.tasks.values()].filter((v) => v.agentId === a.id && v.state === 'succeeded').at(-1);
  render(<><div class="who"><Portrait agent={a} size={66} /><div><b>{a.name}</b><p>{ROLES[a.role].label}</p></div></div><p>{t ? `Works on "${t.title}".` : done ? `Finished "${done.title}".` : a.role === 'courier' ? 'Carries letters between the houses.' : 'Has no task now, and costs nothing.'}</p>{close}</>, card);
}
function choose(p: Pick | null): void {
  chosen = p;
  stage.selected = p;
  stage.wake();
  describePick();
}

seekBar.max = String(events.length);
$('.controls').hidden = false;
play.onclick = () => { if (!playing && position >= events.length) seek(0); setPlaying(!playing); go(); };
$('#again').onclick = () => { seek(0); setPlaying(true); go(); };
$('#end').onclick = () => { seek(events.length); $<HTMLDetailsElement>('#outcome').open = true; $('#outcome summary').focus(); };
speedButton.onclick = () => { speed = speed === 4 ? 1 : speed * 2; speedButton.textContent = `${speed}×`; speedButton.setAttribute('aria-label', `Speed ${speed}×`); stage.timeScale = speed; };
seekBar.oninput = () => { setPlaying(false); seek(Number(seekBar.value)); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && chosen) choose(null); });
render(<Markdown text={festival.result} />, $('#result'));

// Nothing moves while nobody can see it, and nothing starts by itself for people who asked for less motion.
new IntersectionObserver((list) => { const e = list.at(-1)!; stage.asleep = !e.isIntersecting; visible = e.intersectionRatio >= 0.15; go(); }, { threshold: [0, 0.15] }).observe(view);
document.addEventListener('visibilitychange', go);
setPlaying(!still.matches);
report();

const setNight = (v: boolean) => { document.documentElement.classList.toggle('night', v); night.setAttribute('aria-pressed', String(v)); stage.settings = { ...stage.settings, time: v ? 'night' : 'day' }; stage.wake(); };
night.hidden = false;
night.onclick = () => setNight(!document.documentElement.classList.contains('night'));

// The five say hello when somebody touches them.
for (const b of document.querySelectorAll<HTMLButtonElement>('.crew button')) {
  const im = b.querySelector('img')!; const calm = im.src; const happy = `${b.dataset.who!.toLowerCase()}-cheer.png`;
  b.onclick = () => { im.src = happy; if (!still.matches) b.classList.add('jump'); setTimeout(() => { im.src = calm; b.classList.remove('jump'); }, 900); };
}

const copy = $<HTMLButtonElement>('#copy');
copy.hidden = false;
copy.onclick = () => { void navigator.clipboard.writeText($('.setup code').textContent!).then(() => { copy.textContent = 'Copied'; }, () => { copy.textContent = 'Select the lines above to copy them'; }).then(() => setTimeout(() => { copy.textContent = 'Copy the commands'; }, 2500)); };
