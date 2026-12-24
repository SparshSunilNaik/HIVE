import { useEffect, useState } from 'preact/hooks';
import { LIMITS, VERSION, type Settings } from '../../src/shared/contracts.ts';
import { ROLES, ROLE_IDS } from '../../src/shared/roles.ts';
import { get, post } from '../api.ts';
import { attempt, saveSettings, useStore } from '../store.ts';
import { bytes, when } from '../text.ts';
import { CodingTools, OtherPrograms } from './tools.tsx';
import { Button, Choice, Field, Icon, NumberField, Switch } from '../ui.tsx';

export function SettingsView() {
  const s = useStore();
  const v = s.settings!;
  const set = (patch: Partial<Settings>) => void saveSettings(patch, 'Saved.');
  const look = (patch: Partial<Settings['appearance']>) => void saveSettings({ appearance: { ...v.appearance, ...patch } });
  const [health, setHealth] = useState<any>(null);
  const [backups, setBackups] = useState<{ name: string; bytes: number; createdAt: number }[]>([]);
  const check = () => { setHealth(null); get('/provider').then(setHealth).catch(() => {}); };
  useEffect(check, [v.provider, v.ollamaUrl, v.openaiUrl, v.allowRemote]);
  useEffect(() => { get('/backups').then(setBackups).catch(() => {}); }, []);
  const models: { name: string; bytes: number | null; chat: boolean }[] = health?.models ?? [];
  const chat = models.filter((m) => m.chat);
  const m = s.runtime!.measured;
  return <>
    <div class="head"><div><h1>Settings</h1><p class="lead">Changes are saved at once and stay on this computer.</p></div></div>
    <div class="settings">
      <section><h2>Language model</h2>
        <Choice label="Where models run" value={v.provider} options={[{ value: 'ollama', label: 'Ollama on this computer' }, { value: 'openai', label: 'OpenAI-compatible server' }, { value: 'fixture', label: 'None, scripted answers' }]} onChange={(provider) => set({ provider })} />
        {v.provider === 'ollama' && <TextSetting label="Ollama address" value={v.ollamaUrl} onCommit={(ollamaUrl) => set({ ollamaUrl })} />}
        {v.provider === 'openai' && <><TextSetting label="Server address" value={v.openaiUrl} placeholder="http://127.0.0.1:1234/v1" onCommit={(openaiUrl) => set({ openaiUrl })} />
          <p class="hint">{health?.keyConfigured ? 'A key was found in HIVE_OPENAI_API_KEY.' : 'If the server needs a key, set HIVE_OPENAI_API_KEY before you start HIVE. The key never reaches this page.'}</p></>}
        {v.provider !== 'fixture' && <Switch label="Allow servers outside this computer" hint="Your texts would leave this computer, and the provider may charge you. HIVE still asks before each mission." checked={v.allowRemote} onChange={(allowRemote) => set({ allowRemote })} />}
        {v.provider === 'fixture' && <p class="note">Every mission is then marked as a simulation. Useful to try HIVE without a model.</p>}
        <p class={`note ${health && !health.ok ? 'bad' : ''}`} role="status"><Icon name={health && !health.ok ? 'warn' : 'bolt'} /><span class="grow">{health ? `${health.detail}${health.ok && !chat.length ? ' No chat model is installed.' : ''}` : 'Looking for the model server…'}</span><Button kind="plain" class="small" onClick={check}>Check again</Button></p>
        <Field label="Model" hint="HIVE lists what is installed and never downloads a model."><select value={v.defaultModel} onChange={(e) => set({ defaultModel: e.currentTarget.value })}><option value="">Automatic{chat[0] ? ` (${chat[0].name})` : ''}</option>{chat.map((x) => <option key={x.name} value={x.name}>{x.name}{x.bytes ? `, ${bytes(x.bytes)}` : ''}</option>)}{v.defaultModel && !chat.some((x) => x.name === v.defaultModel) && <option value={v.defaultModel}>{v.defaultModel} (not installed)</option>}</select></Field>
        <details class="advanced"><summary>Models for single roles, and lengths</summary><div class="grid">{ROLE_IDS.filter((r) => ROLES[r].model !== 'never').map((r) => <Field key={r} label={ROLES[r].label}><select value={v.roleModels[r] ?? ''} onChange={(e) => { const next = { ...v.roleModels }; if (e.currentTarget.value) next[r] = e.currentTarget.value; else delete next[r]; set({ roleModels: next }); }}><option value="">Same as above</option>{chat.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}</select></Field>)}</div>
          <p class="hint">Different models take turns in memory, which costs time.</p>
          <div class="grid"><NumberField label="Context" unit="tokens" min={2048} max={131_072} value={v.contextTokens} onCommit={(contextTokens) => set({ contextTokens })} /><NumberField label="Longest answer" unit="tokens" min={128} max={16_384} value={v.outputTokens} onCommit={(outputTokens) => set({ outputTokens })} /></div></details>
      </section>
      <section><h2>Work at the same time</h2>
        <div class="grid"><NumberField label="Workers" hint={`Tasks at once, up to ${LIMITS.workers}.`} min={1} max={LIMITS.workers} value={v.maxWorkers} onCommit={(maxWorkers) => set({ maxWorkers })} /><NumberField label="Model slots" hint={`Model calls at once, up to ${LIMITS.modelSlots}.`} min={1} max={LIMITS.modelSlots} value={v.maxModelSlots} onCommit={(maxModelSlots) => set({ maxModelSlots })} /></div>
        <p class="hint">One model slot is right for most laptops. More slots split the same memory and speed.</p>
        <Switch label="Low power" hint="At most two workers and one model call. The model leaves memory after each call, and the colony moves less." checked={v.lowPower} onChange={(lowPower) => set({ lowPower })} />
        <Switch label="Wait when this computer is under pressure" hint="New tasks wait while memory is short or the processor is overloaded." checked={v.pauseOnPressure} onChange={(pauseOnPressure) => set({ pauseOnPressure })} />
        {v.pauseOnPressure && <NumberField label="Highest processor load" unit="percent" min={30} max={100} value={v.maxLoadPercent} onCommit={(maxLoadPercent) => set({ maxLoadPercent })} />}
        <p class="hint">Now: {m.loadPercent === null ? 'load not measured' : `load ${m.loadPercent}%`}, memory pressure {m.memoryPressure === 'unknown' ? 'not available' : m.memoryPressure}, HIVE uses {bytes(m.rssBytes)}.</p>
      </section>
      <section><h2>Limits for new missions</h2><p class="hint">A mission pauses when it reaches one of these, and you can raise it there.</p>
        <div class="grid">
          <NumberField label="Tasks in a plan" min={1} max={LIMITS.tasksPerMission} value={v.budget.maxTasks} onCommit={(n) => set({ budget: { ...v.budget, maxTasks: n } })} />
          <NumberField label="Model calls" min={0} max={2000} value={v.budget.maxModelCalls} onCommit={(n) => set({ budget: { ...v.budget, maxModelCalls: n } })} />
          <NumberField label="Tokens" min={0} max={10_000_000} value={v.budget.maxTokens} onCommit={(n) => set({ budget: { ...v.budget, maxTokens: n } })} />
          <NumberField label="Working time" unit="minutes" min={1} max={1440} value={Math.round(v.budget.maxDurationMs / 60_000)} onCommit={(n) => set({ budget: { ...v.budget, maxDurationMs: n * 60_000 } })} />
          <NumberField label="Retries" min={0} max={1000} value={v.budget.maxRetries} onCommit={(n) => set({ budget: { ...v.budget, maxRetries: n } })} />
          <NumberField label="Runs of coding tools" min={0} max={LIMITS.harnessRuns} value={v.budget.maxHarnessRuns} onCommit={(n) => set({ budget: { ...v.budget, maxHarnessRuns: n } })} />
          <NumberField label="Changes of plan" min={0} max={10} value={v.budget.maxReplans} onCommit={(n) => set({ budget: { ...v.budget, maxReplans: n } })} />
        </div></section>
      <section><h2>Colony</h2>
        <Choice label="Time of day" value={v.appearance.time} options={[{ value: 'auto', label: 'Like outside' }, { value: 'day', label: 'Day' }, { value: 'night', label: 'Night' }]} onChange={(time) => look({ time })} />
        <Choice label="Movement" value={v.appearance.animation} options={[{ value: 'full', label: 'Lively' }, { value: 'calm', label: 'Calm' }, { value: 'off', label: 'Still' }]} onChange={(animation) => look({ animation })} />
        <p class="hint">If your system asks for reduced motion, the colony stays still in any case.</p>
        <Switch label="Speech bubbles" hint="Short lines about recorded events. They are not thoughts of a model." checked={v.appearance.bubbles} onChange={(bubbles) => look({ bubbles })} />
        <Switch label="Names under all agents" checked={v.appearance.nameplates} onChange={(nameplates) => look({ nameplates })} />
        <Switch label="Soft bells" hint="A small sound when a task is done or needs you." checked={v.appearance.sound} onChange={(sound) => look({ sound })} />
      </section>
      <CodingTools />
      <OtherPrograms />
      <section><h2>What agents may do</h2>
        <ul class="rules"><li><b>Never:</b> write to your folders, or grant themselves permissions. HIVE merges nothing: you apply a patch yourself.</li><li><b>After you agree to it in a mission:</b> use a model, read the inputs of that mission, read one folder, run built-in calculations, hand a private copy of a folder to a coding tool, run your test command in such a copy.</li><li><b>Coding tools</b> are programs of their own. Inside the copy they can run commands. With your account, they send text to their provider.</li><li><b>Always:</b> stop when you press "Stop all".</li></ul></section>
      <section><h2>Backups</h2><p class="hint">A backup holds all missions, results and the journal. To restore one, stop HIVE and run "node src/cli.ts restore" with its name.</p>
        <Button icon="down" onClick={() => attempt(async () => { const b = await post('/backups'); setBackups([b, ...backups]); }, 'The backup was saved.')}>Back up now</Button>
        {backups.length > 0 && <ul class="history">{backups.slice(0, 8).map((b) => <li key={b.name}><code>{b.name}</code><small>{when(b.createdAt)}, {bytes(b.bytes)}</small></li>)}</ul>}</section>
      <p class="hint">HIVE {VERSION}, <a href="/license.txt">Apache License 2.0</a>. Copyright 2026 Sparsh Sunil Naik. It uses Preact under the <a href="/preact-license.txt">MIT License</a>, and the fonts <a href="/jersey-license.txt">Jersey 15</a> and <a href="/atkinson-license.txt">Atkinson Hyperlegible Next</a> under the SIL Open Font License.</p>
    </div>
  </>;
}

function TextSetting({ label, value, placeholder, onCommit }: { label: string; value: string; placeholder?: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => { if (text.trim() !== value) onCommit(text.trim()); };
  return <Field label={label}><input type="url" spellcheck={false} value={text} placeholder={placeholder} onInput={(e) => setText(e.currentTarget.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} /></Field>;
}
