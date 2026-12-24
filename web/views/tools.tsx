import { useEffect, useState } from 'preact/hooks';
import { LIMITS, type HarnessId, type HarnessSettings, type HarnessStatus, type Mission, type Settings } from '../../src/shared/contracts.ts';
import type { Capabilities } from '../../src/harness/types.ts';
import { get, post } from '../api.ts';
import { attempt, saveSettings, setMission, useStore } from '../store.ts';
import { when } from '../text.ts';
import { Button, Charm, Choice, Field, Icon, NumberField, Switch, Tag } from '../ui.tsx';

export interface ToolAbout { id: HarnessId; label: string; homepage: string; license: string; install: string; capabilities: Capabilities; confinement: 'own' | 'guard'; limits: string[]; guard: boolean }
export interface ToolInfo { status: HarnessStatus[]; about: ToolAbout[]; sample: string | null; guides: Record<string, string> }

const ABILITIES: [keyof Capabilities, string][] = [['edit', 'Changes files in its copy'], ['localModel', 'Works with the model of HIVE'], ['streaming', 'Reports each step'], ['schema', 'Keeps to an answer form'], ['usage', 'Counts its tokens'], ['mcpClient', 'Can use HIVE itself']];
/** A model run by a tool with its own account is never free, and HIVE cannot see the bill. */
export const SAMPLE_WORK = 'Fix the failing test: correct price.js with the smallest change.';
export const PAYS = 'It uses the account that you set up in the tool. Runs count against your plan there, or are billed. HIVE cannot see how much is left.';

export function CodingTools() {
  const s = useStore();
  const v = s.settings!;
  const [info, setInfo] = useState<ToolInfo | null>(null);
  const load = () => get<ToolInfo>('/harnesses').then(setInfo).catch(() => {});
  useEffect(() => { void load(); }, []);
  const found = (st: HarnessStatus) => setInfo((i) => i && { ...i, status: i.status.map((x) => (x.id === st.id ? st : x)) });
  return <section class="wide" id="coding-tools"><h2>Coding tools</h2>
    <p>Agents can hand work on a project to a coding tool that you have installed. Every tool works on a private copy, and you get a patch. HIVE never installs a tool, signs in, or changes its settings.</p>
    {!info ? <p class="hint">Looking for tools…</p> : <ul class="tool-list">{info.about.map((a) => <Tool key={a.id} about={a} status={info.status.find((x) => x.id === a.id)!} own={v.harnesses[a.id]} sample={info.sample} onStatus={found} />)}</ul>}
    <NumberField label="Tool runs at the same time" hint="All tools together. Each run is a program with a model of its own, so one is right for most laptops." min={1} max={LIMITS.harnessSlots} value={v.maxHarnessSlots} onCommit={(maxHarnessSlots) => saveSettings({ maxHarnessSlots }, 'Saved.')} />
  </section>;
}

function Tool({ about: a, status: st, own, sample, onStatus }: { about: ToolAbout; status: HarnessStatus; own: HarnessSettings; sample: string | null; onStatus: (s: HarnessStatus) => void }) {
  const all = useStore().settings!.harnesses;
  const [busy, setBusy] = useState(false);
  const [path, setPath] = useState(own.path);
  const [model, setModel] = useState(own.model);
  const set = (patch: Partial<HarnessSettings>) => saveSettings({ harnesses: { ...all, [a.id]: { ...own, ...patch } } }, 'Saved.');
  const check = async () => { setBusy(true); const v = await attempt(() => post<HarnessStatus>(`/harnesses/${a.id}/check`)); if (v) onStatus(v); setBusy(false); };
  const ready = st.installed && !st.problem;
  const tryIt = async () => {
    setBusy(true);
    const m = await attempt(() => post<Mission>('/missions', { template: 'change', title: `First run of ${a.label}`, objective: SAMPLE_WORK, workspace: sample, crew: [a.id], testCommand: 'node --test', budget: { maxHarnessRuns: 1 } }));
    setBusy(false);
    if (m) { setMission(m); location.hash = `#/missions/${m.id}`; }
  };
  return <li><div class="tool-head"><Charm task={{ executor: 'harness', harness: { id: a.id } }} size={33} /><h3>{a.label}</h3>
    {!st.installed ? <Tag>Not installed</Tag> : st.problem ? <Tag tone="warn">Needs attention</Tag> : own.enabled ? <Tag tone="good">On</Tag> : <Tag tone="info">Found</Tag>}
    <span class="grow hint">{st.version ? `Version ${st.version}` : ''}</span></div>
    {st.problem && <p class="hint">{st.problem}{!st.installed && <> {/^https?:/.test(a.install) ? '' : `${a.install} `}<a href={a.homepage} target="_blank" rel="noreferrer noopener">Website of {a.label}</a></>}</p>}
    {ready && <Switch label={`Let missions use ${a.label}`} hint="You still agree to it in every mission." checked={own.enabled} onChange={(enabled) => void set({ enabled })} />}
    {ready && own.enabled && <><Choice label="Its model" value={own.source} options={[{ value: 'local', label: 'The model of HIVE' }, { value: 'account', label: `My ${a.label} account` }]} onChange={(source) => void set({ source })} />
      <p class={own.source === 'account' ? 'note' : 'hint'}>{own.source === 'account' ? <><Icon name="warn" /><span>{PAYS}{st.login ? ` The tool says: ${st.login}.` : ''}</span></> : 'Runs on this computer and costs nothing. Small local models often fail at coding tasks.'}</p></>}
    <details class="advanced"><summary>Details and limits</summary>
      <dl class="facts"><dt>Program</dt><dd><code>{st.path ?? 'not found'}</code></dd>{st.login && <><dt>Login</dt><dd>{st.login}</dd></>}<dt>License</dt><dd>{a.license}</dd><dt>Can do</dt><dd>{ABILITIES.filter(([k]) => a.capabilities[k]).map(([, l]) => l).join('. ')}.</dd>
        <dt>Kept in its folder by</dt><dd>{a.confinement === 'own' ? 'The sandbox of the tool, which HIVE has tested.' : `The macOS sandbox that HIVE puts around it.${a.guard ? '' : ' This computer does not have it, so the tool stays off.'}`}</dd><dt>Last checked</dt><dd>{when(st.checkedAt)}</dd></dl>
      {a.limits.length > 0 && <><h4>Known limits</h4><ul class="rules">{a.limits.map((l) => <li key={l}>{l}</li>)}</ul></>}
      <div class="grid"><Field label="Model name" hint="Empty means the default."><input type="text" spellcheck={false} value={model} onInput={(e) => setModel(e.currentTarget.value)} onBlur={() => model.trim() !== own.model && set({ model: model.trim() })} /></Field>
        <Field label="Path of the program" hint="Empty means that HIVE looks for it."><input type="text" spellcheck={false} value={path} onInput={(e) => setPath(e.currentTarget.value)} onBlur={async () => { if (path.trim() !== own.path && await set({ path: path.trim() })) await check(); }} /></Field>
        <NumberField label="Runs at the same time" min={1} max={LIMITS.harnessSlots} value={own.slots} onCommit={(slots) => void set({ slots })} />
        <NumberField label="Longest run" unit="minutes" min={1} max={30} value={own.timeoutMinutes} onCommit={(timeoutMinutes) => void set({ timeoutMinutes })} /></div></details>
    <div class="actions"><Button class="small" disabled={busy} onClick={check}>Check again</Button>{ready && own.enabled && sample && <Button class="small" icon="play" disabled={busy} onClick={tryIt}>Plan a small test</Button>}</div>
  </li>;
}

const CLIENTS = [['claude', 'Claude Code'], ['codex', 'Codex'], ['pi', 'Pi'], ['opencode', 'OpenCode'], ['other', 'Another program']] as const;
export function OtherPrograms() {
  const v = useStore().settings!;
  const [guides, setGuides] = useState<Record<string, string>>({});
  const [client, setClient] = useState<(typeof CLIENTS)[number][0]>('claude');
  const [folders, setFolders] = useState(v.workspaces.join('\n'));
  useEffect(() => { get<ToolInfo>('/harnesses').then((i) => setGuides(i.guides)).catch(() => {}); }, []);
  useEffect(() => setFolders(v.workspaces.join('\n')), [v.workspaces.join('\n')]);
  const save = (patch: Partial<Settings>) => void saveSettings(patch, 'Saved.');
  const commit = () => { const next = folders.split('\n').map((l) => l.trim()).filter(Boolean); if (next.join('\n') !== v.workspaces.join('\n')) save({ workspaces: next }); };
  return <section class="wide" id="other-programs"><h2>Programs that use HIVE</h2>
    <p>Coding tools and scripts can plan missions here. They see only missions that programs have made, and never your settings or your key.</p>
    <Choice label="When a program wants to start a mission" value={v.externalStart} options={[{ value: 'ask', label: 'Always ask me' }, { value: 'safe', label: 'Start harmless ones' }]} onChange={(externalStart) => save({ externalStart })} />
    <p class="hint">{v.externalStart === 'ask' ? 'You get a notice in the colony and start the mission yourself.' : 'Harmless means: it uses only the text it was given, the model on this computer, and no folder and no coding tool.'}</p>
    <Field label="Folders that programs may name" hint="One full path per line. Without a folder here, programs can work only with text."><textarea rows={2} spellcheck={false} value={folders} placeholder="/Users/you/projects/garden" onInput={(e) => setFolders(e.currentTarget.value)} onBlur={commit} /></Field>
    <Choice label="How to connect" value={client} options={CLIENTS.map(([value, label]) => ({ value, label }))} onChange={setClient} />
    {guides[client] && <><pre class="excerpt" tabIndex={0}>{guides[client]}</pre><Button icon="list" onClick={() => attempt(() => navigator.clipboard.writeText(guides[client]!), 'Copied.')}>Copy</Button></>}
    <p class="hint">HIVE does not write into the settings of other programs. You do this step yourself.</p>
  </section>;
}
