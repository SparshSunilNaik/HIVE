import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { DepartmentId, Mission, RoleId } from '../../src/shared/contracts.ts';
import { DEPARTMENTS, ROLES, ROLE_IDS } from '../../src/shared/roles.ts';
import { get, post } from '../api.ts';
import { Colony } from '../colony/view.tsx';
import type { Pick, Stage } from '../colony/stage.ts';
import { progress, type TaskView } from '../state.ts';
import { agentName, agentsOf, attempt, currentMission, missions, startDemo, useStore } from '../store.ts';
import { TASK_STATES, clock, describe, doneBy, duration, plural } from '../text.ts';
import { Bar, Button, Charm, Icon, Link, MissionTag, ModeTag, Portrait, Rows, Tag, TaskTag, roleLabel } from '../ui.tsx';

const go = (path: string) => { location.hash = path; };
export const pickPath = (p: Pick | null) => (p ? `#/colony/${p.kind === 'agent' ? 'agent' : 'place'}/${p.id}` : '#/colony');

export interface Filter { text: string; role: RoleId | ''; state: '' | 'working' | 'resting'; mission: string }
export const NO_FILTER: Filter = { text: '', role: '', state: '', mission: '' };
export function useMatch(f: Filter): (id: string) => boolean {
  const s = useStore();
  const crew = useMemo(() => (f.mission ? agentsOf(f.mission) : null), [f.mission, s.revision]);
  return (id) => {
    const a = s.world.agents.get(id);
    if (!a) return false;
    if (f.role && a.role !== f.role) return false;
    if (f.state && (f.state === 'working') !== s.world.work.has(id)) return false;
    if (crew && !crew.has(id)) return false;
    const q = f.text.trim().toLowerCase();
    return !q || a.name.toLowerCase().includes(q) || roleLabel(a, s.roles).toLowerCase().includes(q);
  };
}
export function FilterBar({ value, onChange }: { value: Filter; onChange: (f: Filter) => void }) {
  const set = (p: Partial<Filter>) => onChange({ ...value, ...p });
  return <div class="filters" role="search">
    <label class="find"><Icon name="search" /><span class="sr">Search agents by name or role</span><input type="search" placeholder="Find an agent" value={value.text} onInput={(e) => set({ text: e.currentTarget.value })} /></label>
    <label><span class="sr">Role</span><select value={value.role} onChange={(e) => set({ role: e.currentTarget.value as RoleId | '' })}><option value="">All roles</option>{ROLE_IDS.map((r) => <option key={r} value={r}>{ROLES[r].plural}</option>)}</select></label>
    <label><span class="sr">State</span><select value={value.state} onChange={(e) => set({ state: e.currentTarget.value as Filter['state'] })}><option value="">Any state</option><option value="working">Working</option><option value="resting">Without a task</option></select></label>
    <label><span class="sr">Mission</span><select value={value.mission} onChange={(e) => set({ mission: e.currentTarget.value })}><option value="">Any mission</option>{missions().slice(0, 30).map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</select></label>
  </div>;
}

export function ColonyView({ selected }: { selected: Pick | null }) {
  const s = useStore();
  const stage = useRef<Stage | null>(null);
  const [filter, setFilter] = useState(NO_FILTER);
  const [tools, setTools] = useState(false);
  const [table, setTable] = useState(false);
  const [welcome, setWelcome] = useState(() => localStorage.getItem('hive.welcomed') === null);
  const filtering = JSON.stringify(filter) !== JSON.stringify(NO_FILTER);
  const match = useMatch(filter);
  const key = filtering ? [...s.world.agents.keys()].filter((id) => !match(id)).join() : '';
  const dim = useMemo(() => { if (!filtering) return null; const out = new Set(key.split(',')); return (id: string) => out.has(id); }, [key, filtering]);
  const known = selected && (selected.kind === 'agent' ? s.world.agents.has(selected.id) : selected.id in DEPARTMENTS) ? selected : null;
  const close = () => { go('/colony'); stage.current?.wake(); };
  const m = currentMission();
  const done = () => { localStorage.setItem('hive.welcomed', '1'); setWelcome(false); };

  return <div class="colony">
    <h1 class="sr">Colony</h1>
    {table ? <AgentTable match={match} /> : <Colony selected={known} dim={dim} onPick={(p) => { location.hash = pickPath(p); }} onStage={(v) => { stage.current = v; }} label={`The colony with ${s.world.agents.size} agents, ${s.world.work.size} of them working. The list view shows the same as text.`} />}
    <p id="stage-help" class="sr">Arrow keys move the view, plus and minus zoom, zero shows the whole village. Use the list view to reach every agent by keyboard.</p>
    <div class="hud"><MissionBar mission={m} /><Meters /></div>
    {!welcome && <Alerts mission={m} />}
    <div class="tools">
      <div class="pad" role="group" aria-label="View">
        {!table && <><Button icon="plus" aria-label="Zoom in" title="Zoom in" onClick={() => stage.current?.zoom(1)} /><Button icon="minus" aria-label="Zoom out" title="Zoom out" onClick={() => stage.current?.zoom(-1)} /><Button icon="home" aria-label="Show the whole village" title="Show the whole village" onClick={() => stage.current?.fit()} /></>}
        <Button icon={table ? 'map' : 'list'} aria-pressed={table} onClick={() => { setTable(!table); setTools(!table || tools); }}>{table ? 'Village' : 'List'}</Button>
        <Button icon="search" aria-expanded={tools} aria-pressed={tools} onClick={() => { setTools(!tools); if (tools) setFilter(NO_FILTER); }}>Find</Button>
      </div>
      {tools && <div class="pad wide"><FilterBar value={filter} onChange={setFilter} />{filtering && <span class="hint" role="status">{plural(s.world.agents.size - key.split(',').filter(Boolean).length, 'agent')}</span>}</div>}
      {!tools && <Ticker />}
    </div>
        {known?.kind === 'agent' && <AgentPanel key={known.id} id={known.id} onClose={close} />}
    {known?.kind === 'department' && <DepartmentPanel key={known.id} id={known.id as DepartmentId} onClose={close} />}
    {welcome && <Welcome onDone={done} />}
  </div>;
}

function Welcome({ onDone }: { onDone: () => void }) {
  const s = useStore();
  const [models, setModels] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { get('/provider').then((h) => { const chat = h.models.filter((m: any) => m.chat); setModels(!h.ok ? 'No model server is running. You can start one later; the demo and the built-in missions work without it.' : chat.length ? `Found ${chat.length === 1 ? `the model ${chat[0].name}` : `${chat.length} chat models`} on this computer.` : 'A model server is running, but it has no chat model yet. HIVE never downloads one by itself.'); }).catch(() => setModels(null)); }, []);
  return <section class="welcome" aria-label="Welcome">
    <h2>Welcome to HIVE</h2>
    <p class="tagline">Little minds. Big ideas.</p>
    <p>You give the colony one objective. It becomes a plan of small tasks, and agents carry them out, pass on the results and check each other.</p>
    <dl>
      <div><dt>{s.world.agents.size} agents live here</dt><dd>An agent is a role with a name. An agent without a task costs nothing.</dd></div>
      <div><dt>{s.runtime!.maxWorkers} can work at once</dt><dd>{s.runtime!.maxModel === 1 ? 'Only one of them can use' : `${s.runtime!.maxModel} of them can use`} the language model at a time, because it needs most of your memory.</dd></div>
      <div><dt>What you see is real</dt><dd>Agents at work, letters and check marks come from recorded events. Strolls and the cat are just for fun.</dd></div>
    </dl>
    {models && <p class="hint"><Icon name="bolt" size={12} /> {models}</p>}
    <div class="actions">
      <Button kind="main" icon="play" disabled={busy} onClick={async () => { setBusy(true); const m = await startDemo(); setBusy(false); if (m) onDone(); }}>Watch the demo</Button>
      <a class="button quiet" href="#/new" onClick={onDone}><span>Start my own</span></a>
      <Button kind="plain" onClick={onDone}>Look around</Button>
    </div>
    <p class="hint">The demo is a simulation: its results are scripted and no model runs. The scheduling, the retries and the recovery are real.</p>
  </section>;
}

function MissionBar({ mission: m }: { mission: Mission | null }) {
  const s = useStore();
  const [busy, setBusy] = useState(false);
  if (!m) return <section class="now" aria-label="Current mission"><h2>The colony is resting</h2><div class="actions"><Button kind="quiet" icon="play" disabled={busy} onClick={async () => { setBusy(true); await startDemo(); setBusy(false); }}>Watch the demo</Button></div></section>;
  const p = progress(s.world, m.id);
  const act = (what: string, text: string) => attempt(() => post(`/missions/${m.id}/${what}`), text);
  return <section class="now" aria-label="Current mission">
    <h2><a href={`#/missions/${m.id}`}>{m.title}</a></h2>
    <div class="tags"><MissionTag state={m.state} /><ModeTag mode={m.mode} /></div>
    {m.state === 'planning' ? <p>A planner is drafting the plan. You review it first.</p> : p.total > 0 && <div class="now-progress"><Bar done={p.done} failed={p.failed} running={p.running} total={p.total} label="Finished tasks" /><p class="numbers">{p.done} of {plural(p.total, 'task')}</p></div>}
    <div class="actions">
      {m.state === 'planned' && <Link to={`/missions/${m.id}`} kind="main">Review and start</Link>}
      {m.state === 'running' && <Button icon="pause" onClick={() => act('pause', 'Paused. Running tasks may finish.')}>Pause</Button>}
      {m.state === 'paused' && <Button kind="main" icon="play" onClick={() => act('resume', 'The mission continues.')}>Resume</Button>}
      {m.state === 'completed' && <Link to={`/missions/${m.id}`} kind="main">Read the result</Link>}
      {['completed', 'failed', 'cancelled'].includes(m.state) && <Link to={`/journal/${m.id}`} kind="quiet" icon="replay">Replay</Link>}
    </div>
  </section>;
}

function Alerts({ mission: m }: { mission: Mission | null }) {
  const s = useStore();
  const waiting = [...s.world.tasks.values()].filter((t) => t.state === 'awaiting_approval');
  const hold = s.runtime!.hold;
  const trouble = m && ['paused', 'failed'].includes(m.state) && m.error;
  const asked = missions().filter((v) => v.requestedAt && v.state === 'planned');
  if (!waiting.length && !hold && !trouble && !asked.length) return null;
  return <div class="alerts" role="status">
    {trouble && <p class="alert"><Icon name="warn" /><span>{m.error}</span></p>}
    {hold && <p class="alert"><Icon name="clock" /><span>{hold}</span></p>}
    {asked.slice(0, 2).map((v) => <p class="alert" key={v.id}><Icon name="warn" /><span>{v.client ?? 'A program'} asks to start "{v.title}". <a href={`#/missions/${v.id}`}>Look at it</a></span></p>)}
    {waiting.slice(0, 3).map((t) => <p class="alert" key={t.id}><Icon name="warn" /><span>"{t.title}" needs your approval. <a href={`#/missions/${t.missionId}/plan`}>Decide</a></span></p>)}
  </div>;
}

function Meters() {
  const s = useStore();
  const r = s.runtime!;
  const tools = r.activeHarness > 0 || Object.values(s.settings!.harnesses).some((h) => h.enabled);
  const dots = (on: number, of: number) => <span class="dots" aria-hidden="true">{Array.from({ length: of }, (_, i) => <i key={i} class={i < on ? 'on' : ''} />)}</span>;
  return <dl class="meters" aria-label="Colony at work">
    <div title="Agents are roles with names. They cost nothing while they rest."><dt>Agents</dt><dd>{r.agents}</dd></div>
    <div title="Workers are the tasks that run at the same time."><dt>Workers</dt><dd>{r.activeWorkers}<small> of {r.maxWorkers}</small>{dots(r.activeWorkers, r.maxWorkers)}</dd></div>
    <div title="A model slot is one language model call at a time."><dt>Model slots</dt><dd>{r.activeModel}<small> of {r.maxModel}</small>{dots(r.activeModel, r.maxModel)}</dd></div>
    {tools && <div title="Runs of coding tools at the same time."><dt>Tool runs</dt><dd>{r.activeHarness}<small> of {r.maxHarness}</small>{dots(r.activeHarness, r.maxHarness)}</dd></div>}
    <div><dt>In queue</dt><dd>{r.queued}</dd></div>
  </dl>;
}

function Ticker() {
  const s = useStore();
  const list = s.recent.filter((e) => !/^(artifact\.created|task\.(ready|started)|plan\.ended|settings\.changed)$/.test(e.type) && !(e.type === 'message.delivered' && e.data.kind === 'assignment')).slice(-1);
  if (!list.length) return null;
  return <section class="ticker" aria-label="Latest event"><ul>{list.map((e) => { const d = describe(e); return <li key={e.seq}><time>{clock(e.at)}</time><span class={d.tone}>{d.text}</span></li>; })}</ul><Link to="/journal">Journal</Link></section>;
}

// ── Inspectors ───────────────────────────────────────────────────────────

function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: any }) {
  const ref = useRef<HTMLElement>(null);
  return <aside class="panel" ref={ref} aria-label={title} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}><Button class="shut" icon="close" aria-label="Close" onClick={onClose} />{children}</aside>;
}

export function AgentPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const s = useStore();
  const a = s.world.agents.get(id);
  const [history, setHistory] = useState<any[]>([]);
  const [detail, setDetail] = useState<any>(null);
  const [name, setName] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const work = s.world.work.get(id) ?? null;
  const live = work ? s.world.tasks.get(work) : undefined;
  // Without a task, the panel shows the last one, so that its result can be read.
  const shown: TaskView | undefined = live ?? [...s.world.tasks.values()].filter((t) => t.agentId === id && t.state !== 'pending').at(-1);
  const stamp = `${shown?.id}:${shown?.state}:${shown?.attempt}`;
  useEffect(() => { get(`/agents/${id}/history`).then(setHistory).catch(() => {}); }, [id, a?.completed]);
  useEffect(() => { setDetail(null); if (shown) get(`/missions/${shown.missionId}/tasks/${shown.id}`).then(setDetail).catch(() => {}); }, [stamp]);
  useEffect(() => { if (!live) return; const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, [!!live]);
  if (!a) return null;
  const role = ROLES[a.role];
  const custom = s.roles.find((r) => r.id === a.customRole);
  const planning = work && !live;
  const chars = live && s.written.get(live.id);
  const needs = shown?.dependsOn.map((k) => [...s.world.tasks.values()].find((t) => t.missionId === shown.missionId && t.key === k)).filter((t): t is TaskView => !!t) ?? [];
  const rename = async () => { const next = name!.trim(); setName(null); if (next && next !== a.name) await attempt(() => post(`/agents/${id}/name`, { name: next }), `This agent is now called ${next}.`); };

  return <Panel title={a.name} onClose={onClose}>
    <div class="who"><Portrait agent={a} size={66} /><div>
      {name === null ? <h2>{a.name}</h2> : <form onSubmit={(e) => { e.preventDefault(); void rename(); }}><input aria-label="New name" maxLength={60} value={name} ref={(el) => { if (el && document.activeElement !== el) el.focus(); }} onInput={(e) => setName(e.currentTarget.value)} onBlur={rename} /></form>}
      <p>{custom?.name ?? role.label}, {DEPARTMENTS[role.department].label}</p>
      {name === null && <Button kind="plain" class="small" onClick={() => setName(a.name)}>Rename</Button>}</div></div>
    <p class="state">{live ? <Tag tone="busy">Working</Tag> : planning ? <Tag tone="busy">Drafting a plan</Tag> : <Tag>No task</Tag>}<span>{live ? 'Holds one worker' : planning ? 'Uses a model slot' : 'Uses no processor time and no model'}</span></p>
    <p class="about">{role.summary}</p>
    {custom && <p class="note">{custom.instructions}</p>}
    {shown ? <section>
      <h3>{live ? 'Current task' : 'Latest task'}</h3>
      <p class="strong"><a href={`#/missions/${shown.missionId}/plan/${shown.id}`}>{shown.title}</a></p>
      <dl class="facts">
        <dt>State</dt><dd><TaskTag state={shown.state} /></dd>
        <dt>Done by</dt><dd><Charm task={shown} /> {doneBy(shown)}{detail?.task.model ? `, ${detail.task.model}` : ''}{detail?.task.tool ? `, ${detail.task.tool.name}` : ''}</dd>
        {live?.startedAt && <><dt>Running for</dt><dd>{duration(now - live.startedAt)}</dd></>}
        {!live && detail?.task.startedAt && detail.task.finishedAt && <><dt>Took</dt><dd>{duration(detail.task.finishedAt - detail.task.startedAt)}</dd></>}
        {!!chars && <><dt>Written so far</dt><dd>{plural(chars, 'character')}</dd></>}
        {detail?.task.harness && <><dt>Files</dt><dd>{({ none: 'Sees no files', read: 'Reads a private copy of the project', write: 'Changes a private copy of the project' } as Record<string, string>)[detail.task.harness.access]}</dd></>}
        {detail?.task.command && <><dt>Command</dt><dd><code>{detail.task.command.join(' ')}</code>, in a private copy without network</dd></>}
        {shown.attempt > 1 && <><dt>Attempt</dt><dd>{shown.attempt}</dd></>}
        <dt>Needs</dt><dd>{needs.length ? <ul class="items">{needs.slice(0, 5).map((t) => <li key={t.id}>{t.title} <small>({TASK_STATES[t.state].toLowerCase()})</small></li>)}{needs.length > 5 && <li>and {needs.length - 5} more</li>}</ul> : 'Nothing else'}</dd>
      </dl>
      {shown.error && <p class="note bad">{shown.error}</p>}
      {detail?.verifications.length > 0 && <><h4>Checks</h4><Checks list={detail.verifications} /></>}
      {detail?.result && <><h4>Result</h4><pre class="excerpt" tabIndex={0}>{detail.result.text.slice(0, 700)}{detail.result.text.length > 700 ? '…' : ''}</pre><Link to={`/missions/${shown.missionId}/plan/${shown.id}`}>Read all of it</Link></>}
    </section> : !planning && <p class="about">{a.role === 'courier' ? 'Carries letters between departments. Each trip stands for a message in the journal.' : 'Waits for a task that fits this role.'}</p>}
    {history.length > 0 && <section><h3>Earlier work</h3><p class="hint">{plural(a.completed, 'task')} finished{a.failed ? `, ${a.failed} failed` : ''}</p><ul class="history">{history.slice(0, 6).map((h, i) => <li key={i}><a href={`#/missions/${h.missionId}/plan/${h.id}`}>{h.title}</a><small>{h.mission}</small></li>)}</ul></section>}
  </Panel>;
}

export function Checks({ list }: { list: { check: string; method: string; verdict: string; detail: string }[] }) {
  const by: Record<string, string> = { objective: 'by code', structure: 'form only', model: 'by a model', simulated: 'scripted' };
  return <ul class="checks">{list.map((v, i) => <li key={i} class={v.verdict}><Icon name={v.verdict === 'pass' ? 'check' : v.verdict === 'fail' ? 'close' : 'warn'} size={12} /><span><b>{v.check}</b> <small>{by[v.method]}</small>{v.detail && <em>{v.detail}</em>}</span></li>)}</ul>;
}

function DepartmentPanel({ id, onClose }: { id: DepartmentId; onClose: () => void }) {
  const s = useStore();
  const d = DEPARTMENTS[id];
  const mine = [...s.world.tasks.values()].filter((t) => ROLES[t.role].department === id && !t.replacedBy && ['running', 'paused'].includes(s.world.missions.get(t.missionId)?.state ?? ''));
  const order = { running: 0, awaiting_approval: 1, retry_wait: 2, ready: 3, pending: 4 } as Record<string, number>;
  const open = mine.filter((t) => t.state in order).sort((a, b) => order[a.state]! - order[b.state]!);
  const team = [...s.world.agents.values()].filter((a) => d.roles.includes(a.role)).sort((a, b) => Number(s.world.work.has(b.id)) - Number(s.world.work.has(a.id)));
  return <Panel title={d.label} onClose={onClose}>
    <h2>{d.label}</h2><p class="about">{d.summary}</p>
    <section><h3>Queue</h3>{open.length ? <ul class="queue">{open.slice(0, 14).map((t) => <li key={t.id}><TaskTag state={t.state} /><a href={`#/missions/${t.missionId}/plan/${t.id}`}>{t.title}</a>{t.agentId && t.state === 'running' && <small>{agentName(t.agentId)}</small>}</li>)}{open.length > 14 && <li><small>and {open.length - 14} more</small></li>}</ul> : <p class="hint">{id === 'courtyard' ? 'Agents without a task wait in this courtyard.' : 'No tasks are waiting here.'}</p>}{mine.length > open.length && <p class="hint">{plural(mine.length - open.length, 'task')} of the current missions finished here.</p>}</section>
    <section><h3>{plural(team.length, 'agent')}</h3><ul class="team">{team.slice(0, 40).map((a) => <li key={a.id}><a href={`#/colony/agent/${a.id}`}><Portrait agent={a} size={33} /><span>{a.name}<small>{s.world.work.has(a.id) ? 'Working' : 'No task'}</small></span></a></li>)}</ul>{team.length > 40 && <p><Link to="/agents">See all in Agents</Link></p>}</section>
  </Panel>;
}

/** The colony as text: the same agents and states without the picture. */
function AgentTable({ match }: { match: (id: string) => boolean }) {
  const s = useStore();
  const list = [...s.world.agents.values()].filter((a) => match(a.id)).sort((a, b) => Number(s.world.work.has(b.id)) - Number(s.world.work.has(a.id)));
  return <div class="as-list"><Rows items={list} height={52} label="All agents" empty={<p class="hint pad-text">No agent matches.</p>} render={(a) => { const w = s.world.work.get(a.id); const t = w ? s.world.tasks.get(w) : null; return <a class="agent-row" href={`#/colony/agent/${a.id}`}><Portrait agent={a} size={33} /><b>{a.name}</b><span>{roleLabel(a, s.roles)}</span><span>{DEPARTMENTS[ROLES[a.role].department].label}</span><span class="grow">{t ? t.title : w ? 'Drafting a plan' : ''}</span>{w ? <Tag tone="busy">Working</Tag> : <Tag>No task</Tag>}</a>; }} /></div>;
}
