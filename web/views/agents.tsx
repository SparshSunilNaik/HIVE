import { useState } from 'preact/hooks';
import { LIMITS, type Agent, type RoleId } from '../../src/shared/contracts.ts';
import { DEPARTMENTS, ROLES, ROLE_IDS } from '../../src/shared/roles.ts';
import { api, post } from '../api.ts';
import { attempt, saveSettings, useStore } from '../store.ts';
import { plural } from '../text.ts';
import { Button, Dialog, Field, NumberField, Portrait, Rows, Tag, roleLabel } from '../ui.tsx';
import { AgentPanel, FilterBar, NO_FILTER, useMatch } from './colony.tsx';

export function AgentsView({ selected }: { selected: string | null }) {
  const s = useStore();
  const [filter, setFilter] = useState(NO_FILTER);
  const [making, setMaking] = useState(false);
  const [remove, setRemove] = useState<string | null>(null);
  const match = useMatch(filter);
  const all = [...s.world.agents.values()];
  const list = all.filter((a) => match(a.id));
  const size = s.settings!.colonySize;
  const custom = all.filter((a) => a.customRole).length;
  return <>
    <div class="head"><div><h1>Agents</h1><p class="lead">{plural(all.length, 'agent')}, {plural(s.runtime!.maxWorkers, 'worker')}, {plural(s.runtime!.maxModel, 'model slot')}. An agent is a role with a name. Only workers do things at the same time, so a larger colony is livelier, not faster.</p></div><Button icon="plus" onClick={() => setMaking(true)}>Custom role</Button></div>
    <div class="roster">
      <section class="roster-main"><FilterBar value={filter} onChange={setFilter} /><p class="hint" role="status">{list.length === all.length ? 'Everyone' : `${plural(list.length, 'agent')} of ${all.length}`}</p>
        <Rows items={list} height={68} label="Agents" empty={<p class="hint pad-text">No agent matches. Try another role or name.</p>} render={(a) => <Row a={a} on={a.id === selected} />} /></section>
      <section class="roster-side">
        <h2>Size of the colony</h2>
        <NumberField label="Agents" hint={`${custom ? `${plural(custom, 'agent')} of them ${custom === 1 ? 'has' : 'have'} a custom role. ` : ''}Up to ${LIMITS.agents.toLocaleString('en-US')}.`} min={10} max={LIMITS.agents} value={size} onCommit={(n) => void saveSettings({ colonySize: n }, `The colony now has ${n} agents.`)} />
        <div class="segments" role="group" aria-label="Common sizes">{[12, 48, 200, 1000].map((n) => <button type="button" key={n} aria-pressed={size === n} onClick={() => saveSettings({ colonySize: n })}>{n}</button>)}</div>
        <h2>Roles</h2>
        <ul class="roles">{ROLE_IDS.map((r) => <li key={r}><button type="button" aria-pressed={filter.role === r} onClick={() => setFilter({ ...filter, role: filter.role === r ? '' : r })}><b>{ROLES[r].plural}</b><small>{ROLES[r].summary}</small><span>{all.filter((a) => a.role === r).length}</span></button></li>)}</ul>
        {s.roles.length > 0 && <><h2>Your roles</h2><ul class="roles">{s.roles.map((r) => <li key={r.id} class="own"><div><b>{r.name}</b><small>Based on {ROLES[r.base].label.toLowerCase()}. {r.instructions.slice(0, 140)}</small></div><Button kind="plain" icon="trash" aria-label={`Remove the role ${r.name}`} onClick={() => setRemove(r.id)} /></li>)}</ul></>}
      </section>
    </div>
    {selected && <div class="over"><AgentPanel key={selected} id={selected} onClose={() => { location.hash = '#/agents'; }} /></div>}
    {making && <RoleDialog onClose={() => setMaking(false)} />}
    {remove && <Dialog title="Remove this role?" onClose={() => setRemove(null)} actions={<><Button onClick={() => setRemove(null)}>Keep it</Button><Button kind="danger" icon="trash" onClick={async () => { await attempt(() => api('DELETE', `/roles/${remove}`), 'The role was removed.'); setRemove(null); }}>Remove</Button></>}><p>Its agents go back to their ordinary role. Results they produced stay.</p></Dialog>}
  </>;
}

function Row({ a, on }: { a: Agent; on: boolean }) {
  const s = useStore();
  const w = s.world.work.get(a.id);
  const t = w ? s.world.tasks.get(w) : null;
  return <a class="agent-row tall" href={`#/agents/${a.id}`} aria-current={on || undefined}><Portrait agent={a} size={50} /><span class="grow"><b>{a.name}</b><small>{roleLabel(a, s.roles)}, {DEPARTMENTS[ROLES[a.role].department].label}</small></span><span class="doing">{t ? t.title : w ? 'Drafting a plan' : a.completed ? `${plural(a.completed, 'task')} finished` : ''}</span>{w ? <Tag tone="busy">Working</Tag> : <Tag>No task</Tag>}</a>;
}

function RoleDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [base, setBase] = useState<RoleId>('researcher');
  const [instructions, setInstructions] = useState('');
  const [agents, setAgents] = useState(3);
  const ready = name.trim().length >= 2 && instructions.trim().length >= 5;
  return <Dialog title="New custom role" onClose={onClose} actions={<><Button onClick={onClose}>Cancel</Button><Button kind="main" disabled={!ready} onClick={async () => { if (await attempt(() => post('/roles', { name: name.trim(), base, instructions: instructions.trim(), agents }), `${plural(agents, 'agent')} took on the new role.`)) onClose(); }}>Create role</Button></>}>
    <p class="hint">A custom role gives some of the agents you have extra instructions. It keeps the permissions of the role it is based on and can never gain more.</p>
    <Field label="Name"><input type="text" maxLength={40} value={name} placeholder="Plain language editor" onInput={(e) => setName(e.currentTarget.value)} /></Field>
    <Field label="Based on"><select value={base} onChange={(e) => setBase(e.currentTarget.value as RoleId)}>{ROLE_IDS.filter((r) => ROLES[r].model !== 'never').map((r) => <option key={r} value={r}>{ROLES[r].label}</option>)}</select></Field>
    <Field label="Instructions"><textarea rows={4} maxLength={1500} value={instructions} placeholder="Prefer short sentences and everyday words." onInput={(e) => setInstructions(e.currentTarget.value)} /></Field>
    <NumberField label="Agents" min={1} max={100} value={agents} onCommit={setAgents} />
  </Dialog>;
}
