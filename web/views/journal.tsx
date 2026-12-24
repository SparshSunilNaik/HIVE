import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { HiveEvent, Mission, MissionDetail } from '../../src/shared/contracts.ts';
import { get } from '../api.ts';
import type { Pick, Stage } from '../colony/stage.ts';
import { Colony } from '../colony/view.tsx';
import { apply, progress, worldFrom, type World } from '../state.ts';
import { attempt, missions, store, useStore, watch } from '../store.ts';
import { clock, describe, duration, plural, when } from '../text.ts';
import { Bar, Button, Empty, Link, Tag } from '../ui.tsx';

const KINDS = [['', 'Everything'], ['mission', 'Missions'], ['task', 'Tasks'], ['message', 'Messages'], ['verification', 'Checks'], ['artifact', 'Results'], ['governor', 'Limits and stops'], ['experiment', 'Experiments'], ['settings', 'Settings'], ['backup', 'Backups']] as const;

export function JournalView({ replay }: { replay: string | null }) {
  return replay ? <Replay key={replay} id={replay} /> : <Log />;
}

function Log() {
  useStore();
  const [kind, setKind] = useState('');
  const [mission, setMission] = useState('');
  const [agent, setAgent] = useState('');
  const [events, setEvents] = useState<HiveEvent[]>([]);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [more, setMore] = useState(true);
  const query = `?${new URLSearchParams({ ...(kind ? { type: kind } : {}), ...(mission ? { mission } : {}), ...(agent ? { agent } : {}) })}`;
  const load = (before?: number) => attempt(() => get<{ events: HiveEvent[]; titles: Record<string, string> }>(`/journal${query}${before ? `&before=${before}` : ''}`)).then((v) => { if (!v) return; setEvents((old) => (before ? [...old, ...v.events] : v.events)); setTitles((old) => ({ ...old, ...v.titles })); setMore(v.events.length === 120); });
  useEffect(() => { void load(); }, [query]);
  useEffect(() => watch((fresh) => { if (!fresh) { void load(); return; } const fit = fresh.filter((e) => (!kind || e.type.startsWith(`${kind}.`)) && (!mission || e.missionId === mission) && (!agent || e.agentId === agent)); if (fit.length) setEvents((old) => { const top = old[0]?.seq ?? 0; const all = [...fit.filter((e) => e.seq > top).reverse(), ...old]; if (all.length <= Math.max(old.length, 1200)) return all; setMore(true); return all.slice(0, Math.max(old.length, 1200)); }); }), [query]);
  const agents = [...store.world.agents.values()].sort((a, b) => a.name.localeCompare(b.name));
  let day = '';
  return <>
    <div class="head"><div><h1>Journal</h1><p class="lead">Everything that happened, in order. Entries are added and never changed.</p></div></div>
    <div class="filters">
      <label><span class="field-label">Show</span><select value={kind} onChange={(e) => setKind(e.currentTarget.value)}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label><span class="field-label">Mission</span><select value={mission} onChange={(e) => setMission(e.currentTarget.value)}><option value="">All missions</option>{missions().map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</select></label>
      <label><span class="field-label">Agent</span><select value={agent} onChange={(e) => setAgent(e.currentTarget.value)}><option value="">All agents</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      {mission && <Link to={`/journal/${mission}`} kind="quiet" icon="replay">Replay this mission</Link>}
    </div>
    {!events.length ? <Empty title="Nothing here yet"><p>{kind || mission || agent ? 'No entry matches these filters.' : 'Entries appear as soon as the colony does something.'}</p></Empty> : <ol class="journal">{events.map((e) => {
      const d = describe(e, titles);
      const today = when(e.at).split(',')[0]!;
      const head = today !== day ? <li class="day" key={`d${e.seq}`}><h2>{today}</h2></li> : null;
      day = today;
      return [head, <li key={e.seq} class={d.tone}><time dateTime={new Date(e.at).toISOString()}>{clock(e.at)}</time><i aria-hidden="true" /><div><span>{e.missionId && e.taskId ? <a href={`#/missions/${e.missionId}/plan/${e.taskId}`}>{d.text}</a> : e.missionId && !mission ? <a href={`#/missions/${e.missionId}`}>{d.text}</a> : d.text}</span>{d.detail && <small>{d.detail}</small>}</div></li>];
    })}</ol>}
    {more && events.length > 0 && <Button onClick={() => load(events.at(-1)!.seq)}>Show earlier entries</Button>}
  </>;
}

const SPEEDS = [0.5, 1, 2, 4, 8];

/** Shows a finished mission again from its journal. It uses the same drawing code as the live colony and changes nothing. */
function Replay({ id }: { id: string }) {
  const s = useStore();
  const [events, setEvents] = useState<HiveEvent[] | null>(null);
  const [base, setBase] = useState<Mission | null>(null);
  const [error, setError] = useState(false);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [selected, setSelected] = useState<Pick | null>(null);
  const stage = useRef<Stage | null>(null);
  const source = useMemo(() => ({ world: worldFrom({ agents: [], missions: [], tasks: [] }) }), []);
  const position = useRef(0);

  const fresh = (m: Mission): World => worldFrom({ agents: [...store.world.agents.values()].map((a) => ({ ...a })), missions: [{ ...m, state: 'planning', outcome: null, error: null, startedAt: null, finishedAt: null }], tasks: [] });
  useEffect(() => { void attempt(async () => { const [list, d] = await Promise.all([get<HiveEvent[]>(`/missions/${id}/events`), get<MissionDetail>(`/missions/${id}`)]); source.world = fresh(d.mission); setBase(d.mission); setEvents(list); }).then((v) => { if (v === null) setError(true); }); }, [id]);

  /** Long pauses in the original are shortened, so that a replay never seems to stand still. */
  const times = useMemo(() => { let t = 0; return (events ?? []).map((e, i) => { if (i) t += Math.min(2500, Math.max(0, e.at - events![i - 1]!.at)); return t; }); }, [events]);
  const total = times.at(-1) ?? 0;
  const cut = events?.length ? events.at(-1)!.at - events[0]!.at > total + 500 : false;

  const seek = (n: number) => {
    if (!events || !base) return;
    source.world = fresh(base);
    for (let i = 0; i < n; i++) apply(source.world, events[i]!);
    position.current = n;
    stage.current?.snap(source.world);
    setAt(n);
  };
  const forward = (n: number) => {
    if (!events) return;
    for (let i = position.current; i < n; i++) { apply(source.world, events[i]!); stage.current?.show(events[i]!, source.world); }
    position.current = n;
    setAt(n);
  };
  useEffect(() => { if (events && stage.current) seek(0); }, [events]);
  useEffect(() => { if (stage.current) stage.current.timeScale = Math.max(1, speed); }, [speed, events]);
  useEffect(() => {
    if (!playing || !events) return;
    if (position.current >= events.length) { setPlaying(false); return; }
    let t = position.current ? times[position.current - 1]! : -300;
    let before = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      t += (now - before) * speed;
      before = now;
      let n = position.current;
      while (n < events.length && times[n]! <= t) n++;
      if (n > position.current) forward(n);
      if (n >= events.length) { clearInterval(timer); setPlaying(false); }
    }, 50);
    return () => clearInterval(timer);
  }, [playing, speed, events]);

  if (error) return <Empty title="There is nothing to replay"><Link to="/journal" kind="quiet" icon="back">Journal</Link></Empty>;
  if (!events || !base) return <p class="hint">Loading…</p>;
  const p = progress(source.world, id);
  const event = at ? events[at - 1]! : null;
  const d = event && describe(event, Object.fromEntries([...source.world.tasks.values()].map((t) => [t.id, t.title])));
  const who = selected?.kind === 'agent' ? s.world.agents.get(selected.id) : null;
  const what = who && source.world.work.get(who.id);
  return <div class="replay">
    <div class="head"><div><Link to={`/missions/${id}`} icon="back">{base.title}</Link><h1>Replay</h1></div><Tag tone="sim">Recording from {when(base.createdAt)}</Tag></div>
    <div class="replay-stage"><Colony selected={selected} onPick={setSelected} source={source} onStage={(v) => { stage.current = v; }} label="Replay of the mission in the colony" /><p id="stage-help" class="sr">This is a recording. The log below the picture says the same in words.</p><span class="badge">Replay, not live</span>{who && <p class="replay-who">{who.name}: {what ? source.world.tasks.get(what)?.title ?? 'Drafting a plan' : 'no task at this moment'}</p>}</div>
    <div class="controls">
      <Button kind="main" icon={playing ? 'pause' : 'play'} aria-label={playing ? 'Pause' : 'Play'} onClick={() => { if (!playing && at >= events.length) seek(0); setPlaying(!playing); }} />
      <Button icon="step" aria-label="Next event" title="Next event" disabled={at >= events.length} onClick={() => { setPlaying(false); forward(Math.min(events.length, at + 1)); }} />
      <label class="grow"><span class="sr">Position</span><input type="range" min={0} max={events.length} value={at} aria-valuetext={`Event ${at} of ${events.length}`} onInput={(e) => { setPlaying(false); seek(Number(e.currentTarget.value)); }} /></label>
      <span class="numbers">{duration(at ? times[at - 1]! : 0) || '0 s'} of {duration(total)}</span>
      <label><span class="sr">Speed</span><select value={speed} onChange={(e) => setSpeed(Number(e.currentTarget.value))}>{SPEEDS.map((v) => <option key={v} value={v}>{v}×</option>)}</select></label>
    </div>
    <div class="replay-now" aria-live="off"><p><b>{d ? d.text : 'Before the first event'}</b>{d?.detail && <small>{d.detail}</small>}</p><div><Bar done={p.done} running={p.running} failed={p.failed} total={p.total} label="Finished tasks" /><p class="numbers">{p.done} of {plural(p.total, 'task')} done at this moment</p></div></div>
    {cut && <p class="hint">Pauses longer than 2.5 seconds are shortened. The journal has the true times.</p>}
  </div>;
}
