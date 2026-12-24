import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { isTerminalMission, type Budget, type HarnessId, type Mission, type MissionDetail, type PermissionScope } from '../../src/shared/contracts.ts';
import { ROLES } from '../../src/shared/roles.ts';
import { TOOLS } from '../../src/shared/tools.ts';
import { ApiError, api, download, get, post } from '../api.ts';
import { Graph } from '../graph.tsx';
import { progress } from '../state.ts';
import { agentName, attempt, loadMission, missions, setMission, startDemo, useStore, watch } from '../store.ts';
import { MODES, OUTCOMES, SCOPES, STRATEGIES, bytes, count, doneBy, duration, plural, when } from '../text.ts';
import { Bar, Button, Charm, Dialog, Empty, Icon, Link, Markdown, MissionTag, ModeTag, OutcomeTag, Portrait, Tag, TaskTag } from '../ui.tsx';
import { Checks } from './colony.tsx';
import { PAYS } from './tools.tsx';

/** Which tools a mission uses, and with whose model. */
const toolsOf = (m: Mission) => (Object.entries(m.harnesses) as [HarnessId, { source: 'local' | 'account'; model: string }][]).map(([id, h]) => ({ id, ...h, label: TOOLS[id].label }));

export function MissionsView() {
  const s = useStore();
  const [show, setShow] = useState<'all' | 'open' | 'done'>('all');
  const all = missions();
  const list = all.filter((m) => show === 'all' || (show === 'done') === isTerminalMission(m.state));
  return <>
    <div class="head"><h1>Missions</h1><div class="segments" role="group" aria-label="Show">{([['all', 'All'], ['open', 'Open'], ['done', 'Finished']] as const).map(([k, l]) => <button type="button" key={k} aria-pressed={show === k} onClick={() => setShow(k)}>{l}</button>)}</div></div>
    {!all.length ? <Empty title="No missions yet"><p>A mission is one objective and the plan that reaches it.</p><div class="actions"><Link to="/new" kind="main" icon="plus">Create the first one</Link><Button icon="play" onClick={async () => { const m = await startDemo(); if (m) location.hash = '#/colony'; }}>Watch the demo</Button></div></Empty>
      : !list.length ? <Empty title="Nothing here">There is no mission in this group.</Empty>
      : <ul class="mission-list">{list.map((m) => { const p = progress(s.world, m.id); return <li key={m.id}><a href={`#/missions/${m.id}`}><span class="grow"><b>{m.title}</b><small>{m.objective}</small></span><span class="tags"><ModeTag mode={m.mode} />{m.outcome && m.outcome !== 'simulated' ? <OutcomeTag outcome={m.outcome} /> : <MissionTag state={m.state} />}</span><span class="when">{['running', 'paused'].includes(m.state) && p.total ? `${p.done} of ${p.total} tasks` : when(m.createdAt)}{m.finishedAt && m.startedAt ? <small>{duration(m.usage.activeMs || m.finishedAt - m.startedAt)}</small> : null}</span></a></li>; })}</ul>}
  </>;
}

const TABS = [['result', 'Result'], ['plan', 'Plan'], ['checks', 'Checks'], ['files', 'Files'], ['budget', 'Budget']] as const;

export function MissionView({ id, tab }: { id: string; tab: string | null }) {
  const s = useStore();
  const [d, setD] = useState<MissionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [remove, setRemove] = useState(false);
  const task = location.hash.split('/')[4] ?? null;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const load = useCallback(() => { loadMission(id).then((v) => { setD(v); setError(null); }).catch((e) => setError(e instanceof ApiError ? e.message : String(e))); }, [id]);
  useEffect(() => {
    load();
    const off = watch((events) => { if (events && !events.some((e) => e.missionId === id)) return; timer.current ??= setTimeout(() => { timer.current = null; load(); }, 600); });
    return () => { off(); if (timer.current) clearTimeout(timer.current); };
  }, [id]);
  if (error && !d) return <Empty title="This mission is not here"><p>{error}</p><Link to="/missions" kind="quiet" icon="back">All missions</Link></Empty>;
  if (!d) return <p class="hint">Loading…</p>;
  const m = s.world.missions.get(id) ?? d.mission;
  const mine = d.tasks.filter((t) => !t.replacedBy);
  const n = (f: (t: (typeof mine)[number]) => boolean) => mine.filter(f).length;
  const final = d.artifacts.findLast((a) => a.kind === 'deliverable');
  const open = tab && TABS.some(([k]) => k === tab) ? tab : final ? 'result' : 'plan';
  const act = (what: string, text: string) => attempt(async () => { setMission(await post<Mission>(`/missions/${id}/${what}`)); load(); }, text);
  const save = (format: 'md' | 'json') => attempt(async () => { const f = await get(`/missions/${id}/export?format=${format}`); download(f.name, f.mediaType, f.text); });
  return <>
    <Link to="/missions" icon="back">All missions</Link>
    <div class="head mission-head"><div><h1>{m.title}</h1><p class="lead">{m.objective}</p><div class="tags"><MissionTag state={m.state} /><ModeTag mode={m.mode} /><Tag title={STRATEGIES[m.strategy].about}>{STRATEGIES[m.strategy].label}</Tag>{m.outcome && m.outcome !== 'simulated' && <OutcomeTag outcome={m.outcome} />}{m.model && <Tag>{m.model}</Tag>}</div></div>
      <div class="actions">
        {m.state === 'running' && <Button icon="pause" onClick={() => act('pause', 'Paused. Running tasks may finish.')}>Pause</Button>}
        {m.state === 'paused' && <Button kind="main" icon="play" onClick={() => act('resume', 'The mission continues.')}>Resume</Button>}
        {!isTerminalMission(m.state) && <Button icon="stop" onClick={() => act('cancel', 'The mission was cancelled.')}>Cancel mission</Button>}
        {m.state === 'completed' && m.template === 'change' && final && <Button kind="main" icon="down" onClick={() => attempt(async () => { const f = await get(`/missions/${id}/patch`); download(f.name, f.mediaType, f.text); }, 'Saved. Run "git apply" with this file in your project to use the change.')}>Save the patch</Button>}
        {isTerminalMission(m.state) && <><Button icon="down" onClick={() => save('md')}>Markdown</Button><Button icon="down" onClick={() => save('json')}>JSON</Button><Link to={`/journal/${id}`} kind="quiet" icon="replay">Replay</Link><Button icon="trash" kind="plain" aria-label="Delete mission" title="Delete mission" onClick={() => setRemove(true)} /></>}
        {!isTerminalMission(m.state) && m.state !== 'planned' && <Link to="/colony" kind="quiet" icon="home">See it in the colony</Link>}
      </div></div>
    {m.error && <p class={`note ${m.state === 'failed' ? 'bad' : ''}`}><Icon name="warn" /> {m.error}</p>}
    {m.client && !m.requestedAt && <p class="hint">Planned by {m.client}, a program on this computer.{m.parentMission && <> It was asked for by <a href={`#/missions/${m.parentMission}`}>another mission</a>, and shares its limits.</>}</p>}
    {m.requestedAt && m.state === 'planned' && <div class="note ask"><Icon name="warn" /><span class="grow">{m.client ?? 'A program'} asks you to start this mission. Read the plan first: that program wrote the name and the objective.</span><Button onClick={() => act('cancel', 'Declined. The program sees that the mission was cancelled.')}>Decline</Button></div>}
    {m.state === 'planning' && <p class="note"><Icon name="clock" /> A planner is drafting the plan with {m.model}. You review it before anything starts.</p>}
    {m.state === 'planned' && <Review m={m} tasks={mine.length} models={n((t) => t.executor === 'model')} runs={n((t) => t.executor === 'harness')} command={mine.find((t) => t.command)?.command ?? null} onStarted={(v) => { setMission(v); location.hash = '#/colony'; }} />}
    {mine.length > 0 && !['planned', 'completed'].includes(m.state) && <div class="progress"><Bar done={n((t) => t.state === 'succeeded')} running={n((t) => t.state === 'running')} failed={n((t) => ['failed', 'blocked', 'cancelled'].includes(t.state))} total={mine.length} label="Finished tasks" /><p class="numbers"><b>{n((t) => t.state === 'succeeded')}</b> of {plural(mine.length, 'task')} done</p></div>}
    <div class="tabs" role="tablist" aria-label="Mission">{TABS.filter(([k]) => k !== 'result' || final).map(([k, l]) => <a key={k} role="tab" aria-selected={open === k} href={`#/missions/${id}/${k}`}>{l}</a>)}</div>
    <div role="tabpanel" aria-label={open}>
      {open === 'result' && final && <Result m={m} d={d} artifact={final.id} />}
      {open === 'plan' && <Plan d={d} task={task} reload={load} />}
      {open === 'checks' && <AllChecks d={d} />}
      {open === 'files' && <Files d={d} />}
      {open === 'budget' && <BudgetTab m={m} reload={load} />}
    </div>
    {remove && <Dialog title="Delete this mission?" onClose={() => setRemove(false)} actions={<><Button onClick={() => setRemove(false)}>Keep it</Button><Button kind="danger" icon="trash" onClick={async () => { const ok = await attempt(() => api('DELETE', `/missions/${id}`), 'The mission was deleted.'); if (ok) location.hash = '#/missions'; }}>Delete</Button></>}><p>"{m.title}", its results and its evidence are removed. This cannot be undone.</p></Dialog>}
  </>;
}

/** The last step before anything runs: what it will do and what it may use. */
export function Review({ m, tasks, models, runs, command, onStarted }: { m: Mission; tasks: number; models: number; runs: number; command: string[] | null; onStarted: (m: Mission) => void }) {
  const [granted, setGranted] = useState<PermissionScope[]>(m.requiredScopes.filter((x) => x !== 'model.remote' && !toolsOf(m).some((t) => t.source === 'account' && x === `harness.${t.id}`)));
  const [busy, setBusy] = useState(false);
  const tools = toolsOf(m);
  const pays = (x: PermissionScope): boolean => tools.some((t) => t.source === 'account' && x === `harness.${t.id}`);
  const about = (x: PermissionScope): string => { const h = tools.find((t) => x === `harness.${t.id}`); return h ? (pays(x) ? PAYS : `It uses ${h.model || 'the model of HIVE'} on this computer.`) : x === 'command.run' && command ? `${command.join(' ')}. ${SCOPES[x].about}` : SCOPES[x].about; };
  const missing = m.requiredScopes.filter((x) => !granted.includes(x));
  return <section class="review" aria-label="Review and start">
    <div><h2>Ready when you are</h2><p>{m.planNote}</p>
      <p><b>{plural(tasks, 'task')}</b>{models ? <>, of which <b>{models}</b> use the language model{m.model ? ` ${m.model}` : ''}</> : runs ? '' : ', and none of them uses a language model'}{runs ? <>{models ? ', and' : ', of which'} <b>{runs}</b> {runs === 1 ? 'goes' : 'go'} to {tools.map((t) => t.label).join(' and ')}</> : ''}. {MODES[m.mode].about}</p>
      <p class="hint">Limits: {plural(m.budget.maxParallel, 'task')} at once, {plural(m.budget.maxModelCalls, 'model call')}, {runs ? `${plural(m.budget.maxHarnessRuns, 'run')} of coding tools, ` : ''}{count(m.budget.maxTokens)} tokens, {duration(m.budget.maxDurationMs)}. The mission pauses when it reaches one.</p></div>
    <div>{m.requiredScopes.length ? <fieldset class="scopes"><legend>This mission needs to</legend>{m.requiredScopes.map((x) => <label key={x} class={x === 'model.remote' || pays(x) ? 'strong-warn' : ''}><input type="checkbox" checked={granted.includes(x)} onChange={(e) => setGranted(e.currentTarget.checked ? [...granted, x] : granted.filter((v) => v !== x))} /><span>{SCOPES[x].label}<small>{(x === 'workspace.read' || x === 'workspace.copy') && m.workspace ? `${m.workspace}. ` : ''}{about(x)}</small></span></label>)}</fieldset> : <p class="hint">It needs no permissions.</p>}
      <Button kind="main" icon="play" disabled={busy || missing.length > 0} onClick={async () => { setBusy(true); const v = await attempt(() => post<Mission>(`/missions/${m.id}/start`, { planHash: m.planHash, scopes: granted })); setBusy(false); if (v) onStarted(v); }}>Start mission</Button>
      {missing.length > 0 && <p class="hint">Allow {missing.length === 1 ? 'the open point' : 'all points'} to start.</p>}</div>
  </section>;
}

function Result({ m, artifact, d }: { m: Mission; artifact: string; d: MissionDetail }) {
  const s = useStore();
  const tasks = d.tasks.length;
  const crew = [...new Set(d.tasks.map((t) => t.agentId))].flatMap((id) => { const a = id && s.world.agents.get(id); return a ? [a] : []; }).slice(0, 30);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => { get(`/missions/${m.id}/artifacts/${artifact}`).then((v) => setText(v.text)).catch((e) => setText(String(e.message))); }, [artifact]);
  const u = m.usage;
  return <div class="result"><article class="paper">{text === null ? <p>Loading…</p> : <Markdown text={text} />}</article>
    <aside aria-label="About this result">{m.outcome && <p class={`verdict ${OUTCOMES[m.outcome].tone}`}><b>{OUTCOMES[m.outcome].label}.</b> {OUTCOMES[m.outcome].about}</p>}
      <dl class="facts"><dt>Took</dt><dd>{duration(u.activeMs)}</dd><dt>Tasks</dt><dd>{tasks}</dd>{u.modelCalls > 0 && <><dt>Model calls</dt><dd>{count(u.modelCalls)}</dd><dt>Tokens</dt><dd>{count(u.promptTokens + u.completionTokens)}</dd></>}{u.harnessRuns > 0 && <><dt>Tool runs</dt><dd>{count(u.harnessRuns)}</dd><dt>Their tokens</dt><dd>{u.harnessTokens ? count(u.harnessTokens) : 'not reported'}</dd></>}<dt>Retries</dt><dd>{u.retries}</dd><dt>Changes of plan</dt><dd>{u.replans}</dd><dt>Finished</dt><dd>{m.finishedAt ? when(m.finishedAt) : ''}</dd></dl>
      {m.state === 'completed' && <ul class="crew" aria-label="Agents who took part">{crew.map((a) => <li key={a.id}><a href={`#/agents/${a.id}`} title={`${a.name}, ${ROLES[a.role].label}`}><Portrait agent={a} size={44} /><span class="sr">{a.name}, {ROLES[a.role].label}</span></a></li>)}</ul>}</aside></div>;
}

function Plan({ d, task, reload }: { d: MissionDetail; task: string | null; reload: () => void }) {
  const id = d.mission.id;
  const t = d.tasks.find((v) => v.id === task);
  const select = (v: string) => { const y = window.scrollY; location.hash = `#/missions/${id}/plan/${v}`; requestAnimationFrame(() => window.scrollTo(0, y)); };
  const waiting = d.tasks.filter((v) => v.state === 'awaiting_approval');
  if (!d.tasks.length) return <p class="hint">There is no plan yet.</p>;
  return <>
    {waiting.map((w) => <div class="note ask" key={w.id}><Icon name="warn" /><span class="grow">"{w.title}" waits for your approval.</span><Button kind="main" icon="check" onClick={() => attempt(() => post(`/missions/${id}/tasks/${w.id}/decision`, { approve: true }), 'Approved.').then(reload)}>Approve</Button><Button onClick={() => attempt(() => post(`/missions/${id}/tasks/${w.id}/decision`, { approve: false }), 'Declined.').then(reload)}>Decline</Button></div>)}
    <Graph tasks={d.tasks} selected={task} onSelect={select} />
    {t ? <TaskDetail key={t.id} missionId={id} taskId={t.id} state={`${t.state}${t.attempt}`} /> : <p class="hint">Choose a task to see what it does, what it needs and what came out.</p>}
    <details class="all-tasks"><summary>All tasks as a list</summary><div class="scroll" tabIndex={0} role="region" aria-label="All tasks"><table><thead><tr><th>Task</th><th>Role</th><th>State</th><th>Done by</th><th class="num">Time</th></tr></thead><tbody>{d.tasks.map((v) => <tr key={v.id}><td><button type="button" class="link" onClick={() => select(v.id)}>{v.title}</button></td><td>{ROLES[v.role].label}</td><td><TaskTag state={v.state} /></td><td>{v.agentId ? agentName(v.agentId) : ''}</td><td class="num">{v.startedAt && v.finishedAt ? duration(v.finishedAt - v.startedAt) : ''}</td></tr>)}</tbody></table></div></details>
  </>;
}

function TaskDetail({ missionId, taskId, state }: { missionId: string; taskId: string; state: string }) {
  const [v, setV] = useState<any>(null);
  useEffect(() => { get(`/missions/${missionId}/tasks/${taskId}`).then(setV).catch(() => {}); }, [taskId, state]);
  if (!v) return <p class="hint">Loading…</p>;
  const t = v.task;
  return <section class="task-detail" aria-label="Task"><div><h2>{t.title}</h2><p>{t.description}</p>
    <dl class="facts"><dt>State</dt><dd><TaskTag state={t.state} /></dd><dt>Role</dt><dd>{ROLES[t.role as 'planner'].label}</dd><dt>Done by</dt><dd><Charm task={t} /> {doneBy(t)}{t.model ? `, ${t.model}` : ''}{t.tool ? `, ${t.tool.name}` : ''}</dd>{t.agentId && <><dt>Agent</dt><dd><a href={`#/colony/agent/${t.agentId}`}>{agentName(t.agentId)}</a></dd></>}{t.dependsOn.length > 0 && <><dt>Needs</dt><dd>{t.dependsOn.length > 6 ? plural(t.dependsOn.length, 'other task') : t.dependsOn.join(', ')}</dd></>}{t.expected && <><dt>Expected</dt><dd>{t.expected}</dd></>}</dl>
    {t.error && <p class="note bad">{t.error}</p>}
    {v.attempts.length > 0 && <><h3>Attempts</h3><ul class="items">{v.attempts.map((a: any) => <li key={a.attempt}><b>{a.attempt}.</b> {agentName(a.agentId)}, {({ succeeded: 'done', failed: 'failed', running: 'in work', discarded: 'discarded', interrupted: 'interrupted', cancelled: 'cancelled' } as Record<string, string>)[a.state] ?? a.state}{a.finishedAt ? `, ${duration(a.finishedAt - a.startedAt)}` : ''}{a.completionTokens ? `, ${plural(a.promptTokens + a.completionTokens, 'token')}` : ''}{a.info && <AttemptInfo text={a.info} />}{a.error && <small>{a.error}</small>}</li>)}</ul></>}
    {v.verifications.length > 0 && <><h3>Checks</h3><Checks list={v.verifications} /></>}</div>
    <div>{v.result ? <><h3>Result</h3><Content artifact={v.result.artifact} text={v.result.text} /></> : <p class="hint">There is no result yet.</p>}</div></section>;
}

/** What HIVE noted about one run of a coding tool. */
function AttemptInfo({ text }: { text: string }) {
  let i: any = null;
  try { i = JSON.parse(text); } catch { /* an older note */ }
  return i?.tool ? <small>{TOOLS[i.tool as HarnessId]?.label ?? i.tool}{i.version ? ` ${i.version}` : ''}, {i.source === 'account' ? 'your account' : 'local model'}{i.model ? ` ${i.model}` : ''}{i.toolUses ? `, ${plural(i.toolUses, 'step')}` : ''}</small> : null;
}

function Content({ artifact, text }: { artifact: { mediaType: string }; text: string }) {
  if (artifact.mediaType === 'text/markdown') return <article class="paper small"><Markdown text={text} /></article>;
  let shown = text;
  try { shown = JSON.stringify(JSON.parse(text), null, 2); } catch { /* plain text */ }
  return <pre class="excerpt tall" tabIndex={0}>{shown.slice(0, 60_000)}</pre>;
}

function AllChecks({ d }: { d: MissionDetail }) {
  const groups = d.tasks.map((t) => ({ t, list: d.verifications.filter((v) => v.taskId === t.id) })).filter((g) => g.list.length);
  if (!groups.length) return <p class="hint">Nothing has been checked yet.</p>;
  const n = (method: string, verdict: string) => d.verifications.filter((v) => v.method === method && v.verdict === verdict).length;
  return <><p>{d.mission.mode === 'simulation' ? 'These checks are part of the script. ' : ''}Code confirmed {n('objective', 'pass')} and refused {n('objective', 'fail')}. Models approved {n('model', 'pass')} and refused {n('model', 'fail')}. A check by a model is an opinion, not proof.</p>
    <div class="check-groups">{groups.slice(0, 150).map(({ t, list }) => <section key={t.id}><h3><a href={`#/missions/${d.mission.id}/plan/${t.id}`}>{t.title}</a>{t.replacedBy && <small> (replaced)</small>}</h3><Checks list={list} /></section>)}</div></>;
}

function Files({ d }: { d: MissionDetail }) {
  const [open, setOpen] = useState<string | null>(null);
  const [text, setText] = useState('');
  const kinds = { input: 'Input', result: 'Result', verification: 'Check', deliverable: 'Deliverable' } as const;
  const load = (id: string) => get(`/missions/${d.mission.id}/artifacts/${id}`);
  if (!d.artifacts.length) return <p class="hint">There are no files yet.</p>;
  return <div class="scroll" tabIndex={0} role="region" aria-label="Files"><table class="files"><thead><tr><th>Name</th><th>Kind</th><th class="num">Version</th><th class="num">Size</th><th>Checksum</th><th><span class="sr">Save</span></th></tr></thead><tbody>{d.artifacts.flatMap((a) => [<tr key={a.id}><td><button type="button" class="link" aria-expanded={open === a.id} onClick={async () => { if (open === a.id) return setOpen(null); const v = await attempt(() => load(a.id)); if (v) { setText(v.text); setOpen(a.id); } }}>{a.name}</button></td><td>{kinds[a.kind]}</td><td class="num">{a.version}</td><td class="num">{bytes(a.bytes)}</td><td><code title={a.sha256}>{a.sha256.slice(0, 12)}</code></td><td><Button kind="plain" icon="down" aria-label={`Save ${a.name}`} onClick={() => attempt(async () => { const v = await load(a.id); download(a.name.split('/').at(-1)!, a.mediaType, v.text); })} /></td></tr>, ...(open === a.id ? [<tr key={`${a.id}o`}><td colSpan={6}><Content artifact={a} text={text} /></td></tr>] : [])])}</tbody></table></div>;
}

const LIMIT_NAMES: [keyof Budget, string, (m: Mission) => number | null, (n: number) => string][] = [
  ['maxModelCalls', 'Model calls', (m) => m.usage.modelCalls, count], ['maxHarnessRuns', 'Runs of coding tools', (m) => m.usage.harnessRuns, count], ['maxTokens', 'Tokens', (m) => m.usage.promptTokens + m.usage.completionTokens + m.usage.harnessTokens, count], ['maxDurationMs', 'Working time', (m) => m.usage.activeMs, duration],
  ['maxRetries', 'Retries', (m) => m.usage.retries, count], ['maxReplans', 'Changes of plan', (m) => m.usage.replans, count], ['maxMessages', 'Messages', (m) => m.usage.messages, count], ['maxOutputBytes', 'Stored results', (m) => m.usage.outputBytes, bytes],
  ['maxParallel', 'Tasks at once', () => null, count], ['maxAgents', 'Agents', () => null, count], ['maxTasks', 'Tasks in the plan', () => null, count],
];
function BudgetTab({ m, reload }: { m: Mission; reload: () => void }) {
  const raise = (key: keyof Budget) => attempt(async () => { setMission(await post(`/missions/${m.id}/budget`, { [key]: Math.max(1, m.budget[key]) * 2 })); reload(); }, 'The limit was doubled.');
  return <><p>A mission that reaches a limit pauses and keeps its results. Raise the limit and resume to continue.</p><table class="budget"><thead><tr><th>Limit</th><th class="num">Used</th><th class="num">Allowed</th><th><span class="sr">Share</span></th><th><span class="sr">Raise</span></th></tr></thead><tbody>{LIMIT_NAMES.map(([key, label, used, format]) => { const u = used(m); return <tr key={key}><td>{label}</td><td class="num">{u === null ? '' : format(u)}</td><td class="num">{format(m.budget[key])}</td><td class="share">{u !== null && <Bar done={Math.min(u, m.budget[key])} total={Math.max(1, m.budget[key])} label={label} />}</td><td>{!isTerminalMission(m.state) && u !== null && <Button kind="plain" class="small" onClick={() => raise(key)}>Double</Button>}</td></tr>; })}</tbody></table></>;
}
