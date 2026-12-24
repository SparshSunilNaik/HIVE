import { useEffect, useRef, useState } from 'preact/hooks';
import { HARNESS_IDS, LIMITS, type Budget, type CreateMission, type HarnessId, type Mission, type MissionInput, type RoleId, type StrategyId, type TemplateInfo } from '../../src/shared/contracts.ts';
import { hash32 } from '../../src/shared/random.ts';
import { TOOLS } from '../../src/shared/tools.ts';
import { get, post } from '../api.ts';
import { attempt, setMission, useStore } from '../store.ts';
import { MODES, STRATEGIES, bytes } from '../text.ts';
import { SAMPLE_WORK } from './tools.tsx';
import { Button, Charm, Field, Icon, Link, ModeTag, NumberField, Portrait, Switch } from '../ui.tsx';

const FREE: StrategyId[] = ['direct', 'pipeline', 'map_reduce', 'planner_executor_verifier', 'competing', 'hierarchical'];
/** Who greets you on a template card. */
const HOST: Record<string, RoleId> = { 'demo-festival': 'coordinator', 'demo-rush': 'courier', packing: 'developer', table: 'analyst', folder: 'archivist', change: 'developer', inspect: 'verifier', documents: 'researcher', compare: 'critic', question: 'planner' };
interface Advice { template: string | null; strategy: StrategyId; why: string[]; but: string[]; history: { missions: number; completed: number; medianSeconds: number | null } | null }
const lines = (s: string): string[] => s.split('\n').map((l) => l.trim()).filter(Boolean);

export function NewMission({ template }: { template: string | null }) {
  const s = useStore();
  const [list, setList] = useState<TemplateInfo[] | null>(null);
  const [health, setHealth] = useState<any>(null);
  const [objective, setObjective] = useState('');
  const [inputs, setInputs] = useState<MissionInput[]>([]);
  const [workspace, setWorkspace] = useState('');
  const [strategy, setStrategy] = useState<StrategyId | ''>('');
  const [constraints, setConstraints] = useState('');
  const [acceptance, setAcceptance] = useState('');
  const [gateFinal, setGate] = useState(false);
  const [budget, setBudget] = useState<Partial<Budget>>({});
  const [remoteDraft, setRemoteDraft] = useState(false);
  const [busy, setBusy] = useState(false);
  const [paste, setPaste] = useState('');
  const [crew, setCrew] = useState<HarnessId[]>([]);
  const [reviewer, setReviewer] = useState<HarnessId | 'model' | ''>('');
  const [test, setTest] = useState('');
  const [sample, setSample] = useState<string | null>(null);
  const [advice, setAdvice] = useState<Advice | null>(null);
  const enabled = HARNESS_IDS.filter((h) => s.settings!.harnesses[h].enabled);
  useEffect(() => { attempt(() => get<TemplateInfo[]>('/templates')).then((v) => v && setList(v)); get('/provider').then(setHealth).catch(() => {}); }, []);
  const t = list?.find((v) => v.id === template) ?? null;
  const filled = useRef(false);
  // The texts of a template never carry over into another mission.
  useEffect(() => {
    if (t) { setObjective(t.objective); setInputs(t.sampleInputs); setStrategy(''); filled.current = true; }
    else if (filled.current) { filled.current = false; setObjective(''); setInputs([]); }
  }, [t?.id]);
  useEffect(() => { if (!t?.tools) return; setCrew(enabled.slice(0, 1)); get('/harnesses').then((i) => setSample(i.sample)).catch(() => {}); }, [t?.id]);
  // The suggestion follows the text, but not every single key.
  useEffect(() => {
    if (template !== 'own' || objective.trim().length < 3) return setAdvice(null);
    const timer = setTimeout(() => { post<Advice>('/advise', { objective, inputs: inputs.map((i) => ({ name: i.name, text: i.text })) }).then(setAdvice).catch(() => {}); }, 400);
    return () => clearTimeout(timer);
  }, [template, objective, inputs]);
  if (!list) return <p class="hint">Loading…</p>;

  if (!template) return <>
    <div class="head"><h1>What should the colony do?</h1></div>
    <form class="ask-box" onSubmit={(e) => { e.preventDefault(); if (objective.trim().length > 2) location.hash = '#/new/own'; }}>
      <Field label="Your objective" hint="One or two sentences. Say what the result should be."><textarea rows={3} maxLength={LIMITS.objectiveChars} value={objective} placeholder="Compare three ways to organise our reading club, and recommend one." onInput={(e) => setObjective(e.currentTarget.value)} /></Field>
      <Button type="submit" kind="main" disabled={objective.trim().length < 3}>Continue</Button>
    </form>
    <h2 class="or">Or start from something that works</h2>
    <ul class="templates">{list.map((v) => <li key={v.id}><a href={`#/new/${v.id}`}><b><Portrait agent={{ seed: hash32(v.id), role: HOST[v.id] ?? 'planner', customRole: null }} size={44} />{v.title}</b><span>{v.summary}</span><ModeTag mode={v.mode} /></a></li>)}</ul>
  </>;

  const live = (t?.mode ?? 'live') === 'live';
  const needs = t?.needs ?? 'text';
  const chat = health?.models?.filter((m: any) => m.chat) ?? [];
  const model = s.settings!.defaultModel || chat[0]?.name;
  const size = inputs.reduce((n, i) => n + new Blob([i.text]).size, 0);
  const addFiles = (files: FileList | null) => attempt(async () => {
    const next = [...inputs];
    for (const f of [...(files ?? [])]) {
      if (f.size > LIMITS.inputBytes) throw new Error(`"${f.name}" is larger than 2 MB.`);
      const text = await f.text();
      if (text.includes('\0')) throw new Error(`"${f.name}" is not a text file.`);
      const type = /\.csv$/i.test(f.name) ? 'text/csv' : /\.json$/i.test(f.name) ? 'application/json' : /\.md$/i.test(f.name) ? 'text/markdown' : 'text/plain';
      const at = next.findIndex((i) => i.name === f.name);
      if (at >= 0) next.splice(at, 1);
      next.push({ name: f.name, mediaType: type, text });
    }
    setInputs(next);
  });
  const create = async () => {
    setBusy(true);
    const request: CreateMission = { objective, template: t?.id ?? null, constraints: lines(constraints), acceptance: lines(acceptance), gateFinal, budget, ...(remoteDraft ? { allowRemoteDraft: true } : {}), ...(t ? {} : { mode: 'live' }), ...(strategy ? { strategy } : {}), ...(t?.tools ? { crew } : {}), ...(t?.id === 'change' ? { reviewer: reviewer || null, testCommand: test.trim() || null } : {}), ...(needs === 'folder' ? { workspace } : {}), ...(inputs.length && !t?.demo && needs !== 'folder' ? { inputs } : {}) };
    const m = await attempt(() => post<Mission>('/missions', request));
    setBusy(false);
    if (m) { setMission(m); location.hash = `#/missions/${m.id}`; }
  };
  const drafts = live && (strategy || t?.strategy) === 'planner_executor_verifier';
  const blocked = objective.trim().length < 3 ? 'Write an objective first.' : needs === 'folder' && !workspace.trim() ? 'Enter a folder first.' : t?.tools && !crew.length ? 'Choose a coding tool first.' : (needs === 'csv' || needs === 'json') && !inputs.length ? 'Add a file first.' : t?.id === 'documents' && !inputs.length ? 'Add at least one document first.' : drafts && health?.remote && !remoteDraft ? 'Allow the draft first, or choose another way to work.' : null;

  return <>
    <Link to="/new" icon="back">Other ideas</Link>
    <div class="head"><div><h1>{t?.title ?? 'New mission'}</h1>{t && <p class="lead">{t.summary}</p>}</div><ModeTag mode={t?.mode ?? 'live'} /></div>
    <div class="form">
      <p class="hint">{MODES[t?.mode ?? 'live'].about}</p>
      {live && !t?.tools && health && (health.ok && model ? <p class="note"><Icon name="bolt" /> Uses {model}{health.remote ? ' on a server that is not this computer' : ' on this computer'}. <a href="#/settings">Change</a></p> : <p class="note bad"><Icon name="warn" /> <span>{health.ok ? 'The model server has no chat model.' : health.detail} You can set this up in <a href="#/settings">Settings</a>. Missions marked "Ordinary code" work without a model.</span></p>)}
      {!t?.demo && <Field label="Objective"><textarea rows={3} maxLength={LIMITS.objectiveChars} value={objective} onInput={(e) => setObjective(e.currentTarget.value)} /></Field>}
      {needs === 'folder' && <Field label="Folder" hint="The full path of one project folder. HIVE only reads it, and only during this mission."><input type="text" spellcheck={false} placeholder="/Users/you/projects/garden" value={workspace} onInput={(e) => setWorkspace(e.currentTarget.value)} /></Field>}
      {t?.tools && <>
        {t.id === 'change' && sample && workspace !== sample && <p class="hint sample">Only want to see how it works? <Button class="small" onClick={() => { setWorkspace(sample); setObjective(SAMPLE_WORK); setTest('node --test'); }}>Use the sample project</Button></p>}
        {!enabled.length ? <p class="note bad"><Icon name="warn" /><span>No coding tool is turned on. You can do that in <a href="#/settings">Settings</a>, under "Coding tools".</span></p>
          : <fieldset class="strategies"><legend>{t.id === 'change' ? 'Who proposes a change?' : 'Who reads the project?'}</legend>{enabled.map((h) => <label key={h}><input type="checkbox" checked={crew.includes(h)} disabled={!crew.includes(h) && crew.length >= 3} onChange={(e) => setCrew(e.currentTarget.checked ? [...crew, h] : crew.filter((c) => c !== h))} /><span><b><Charm task={{ executor: 'harness', harness: { id: h } }} /> {TOOLS[h].label}</b><small>{s.settings!.harnesses[h].source === 'account' ? 'Uses your account with this tool.' : `Uses ${s.settings!.harnesses[h].model || 'the model of HIVE'} on this computer.`}</small></span></label>)}</fieldset>}
        {t.id === 'change' && crew.length > 1 && <p class="hint">Each tool works on a copy of its own, one after the other or side by side. HIVE tries every change and picks one. It never mixes them.</p>}
        {t.id === 'change' && <><Field label="Test command" hint="One program with arguments, such as npm test. It runs in a private copy, before and after each change. Without it, nothing shows that a change works."><input type="text" spellcheck={false} placeholder="npm test" value={test} onInput={(e) => setTest(e.currentTarget.value)} /></Field>
          <Field label="Who reads the change afterwards?" hint="A second opinion. It is not proof."><select value={reviewer} onChange={(e) => setReviewer(e.currentTarget.value as HarnessId)}><option value="">Nobody</option><option value="model">The model of HIVE</option>{enabled.map((h) => <option key={h} value={h}>{TOOLS[h].label}</option>)}</select></Field></>}
      </>}
      {['text', 'csv', 'json'].includes(needs) && <div class="inputs"><h2>{needs === 'csv' ? 'Table' : needs === 'json' ? 'Items' : 'Documents'}{!t && <small> (optional)</small>}</h2>
        {inputs.length > 0 && <ul>{inputs.map((i) => <li key={i.name}><details><summary><b>{i.name}</b> <small>{bytes(new Blob([i.text]).size)}{t?.sampleInputs.includes(i) ? ', sample' : ''}</small></summary><pre class="excerpt" tabIndex={0}>{i.text.slice(0, 1500)}{i.text.length > 1500 ? '…' : ''}</pre></details><Button kind="plain" icon="close" aria-label={`Remove ${i.name}`} onClick={() => setInputs(inputs.filter((v) => v !== i))} /></li>)}</ul>}
        <div class="actions"><label class="button quiet file"><Icon name="plus" /><span>Add {needs === 'text' ? 'text files' : 'a file'}</span><input type="file" multiple={needs === 'text'} accept={needs === 'csv' ? '.csv,text/csv' : needs === 'json' ? '.json,application/json' : '.txt,.md,.csv,.json,text/*'} onChange={(e) => { void addFiles(e.currentTarget.files); e.currentTarget.value = ''; }} /></label>
          {needs === 'text' && <details class="paste"><summary>Paste text</summary><textarea rows={5} aria-label="Text to add" value={paste} onInput={(e) => setPaste(e.currentTarget.value)} /><Button disabled={!paste.trim()} onClick={() => { let n = 1; while (inputs.some((i) => i.name === `note-${n}.txt`)) n++; setInputs([...inputs, { name: `note-${n}.txt`, mediaType: 'text/plain', text: paste }]); setPaste(''); }}>Add this text</Button></details>}</div>
        {size > LIMITS.inputBytes && <p class="error">All inputs together may have 2 MB. Remove one.</p>}</div>}
      {!t && <fieldset class="strategies"><legend>How should the colony work?</legend><label><input type="radio" name="strategy" checked={strategy === ''} onChange={() => setStrategy('')} /><span><b>Let HIVE choose</b><small>{advice ? `It would take: ${STRATEGIES[advice.strategy].label}.` : 'Picks the simplest way that fits the objective and the documents.'}</small></span></label>{FREE.map((k) => <label key={k}><input type="radio" name="strategy" checked={strategy === k} onChange={() => setStrategy(k)} /><span><b>{STRATEGIES[k].label}</b><small>{STRATEGIES[k].about}</small></span></label>)}</fieldset>}
      {!t && advice && !strategy && <section class="advice" aria-label="Why this way" aria-live="polite"><h3>Why "{STRATEGIES[advice.strategy].label}"?</h3><ul class="rules">{advice.why.map((w) => <li key={w}>{w}</li>)}{advice.but.map((w) => <li key={w}><b>But:</b> {w}</li>)}{advice.history && <li>Of your last {advice.history.missions} missions of this kind, {advice.history.completed} were completed{advice.history.medianSeconds ? `, half of them within ${advice.history.medianSeconds} seconds` : ''}.</li>}</ul><p class="hint">Fixed rules, not a model. You can choose another way above.</p></section>}
      {!t?.demo && <details class="advanced"><summary>Rules, checks and limits</summary>
        {live && <><Field label="Rules to follow" hint="One per line."><textarea rows={2} value={constraints} placeholder="No more than 300 words" onInput={(e) => setConstraints(e.currentTarget.value)} /></Field>
        <Field label="How to tell that it is good" hint="One per line. HIVE checks what code can check, and asks a model about the rest."><textarea rows={2} value={acceptance} placeholder="Names at least two risks" onInput={(e) => setAcceptance(e.currentTarget.value)} /></Field></>}
        <Switch label="Ask me before the final text is written" checked={gateFinal} onChange={setGate} />
        <div class="grid">
          <NumberField label="Tasks at once" min={1} max={LIMITS.workers} value={budget.maxParallel ?? s.settings!.budget.maxParallel} onCommit={(n) => setBudget({ ...budget, maxParallel: n })} />
          {t?.tools && <NumberField label="Runs of coding tools" min={1} max={LIMITS.harnessRuns} value={budget.maxHarnessRuns ?? s.settings!.budget.maxHarnessRuns} onCommit={(n) => setBudget({ ...budget, maxHarnessRuns: n })} />}
          {live && <><NumberField label="Tasks in the plan" min={1} max={LIMITS.tasksPerMission} value={budget.maxTasks ?? s.settings!.budget.maxTasks} onCommit={(n) => setBudget({ ...budget, maxTasks: n })} />
          <NumberField label="Model calls" min={1} max={2000} value={budget.maxModelCalls ?? s.settings!.budget.maxModelCalls} onCommit={(n) => setBudget({ ...budget, maxModelCalls: n })} />
          <NumberField label="Tokens" min={1000} max={10_000_000} value={budget.maxTokens ?? s.settings!.budget.maxTokens} onCommit={(n) => setBudget({ ...budget, maxTokens: n })} /></>}
          <NumberField label="Working time" unit="minutes" min={1} max={1440} value={Math.round((budget.maxDurationMs ?? s.settings!.budget.maxDurationMs) / 60_000)} onCommit={(n) => setBudget({ ...budget, maxDurationMs: n * 60_000 })} />
        </div></details>}
      {drafts && health?.remote && <Switch label="Let the remote model draft the plan" hint="Sends your objective and the beginning of each document to that server now, before you review the plan." checked={remoteDraft} onChange={setRemoteDraft} />}
      <div class="actions end"><Button kind="main" disabled={busy || !!blocked || size > LIMITS.inputBytes} onClick={create}>{busy ? 'Planning…' : 'Make a plan'}</Button><span class="hint">{blocked ?? (drafts ? 'One or two model calls draft the plan now. You review it before any agent starts.' : 'You see the plan before anything starts.')}</span></div>
    </div>
  </>;
}
