import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { takeKey, saveKey, post } from './api.ts';
import { attempt, connect, dismiss, store, useStore, watch } from './store.ts';
import { chime } from './sound.ts';
import { Button, Icon, Link } from './ui.tsx';
import { AgentsView } from './views/agents.tsx';
import { ColonyView } from './views/colony.tsx';
import { JournalView } from './views/journal.tsx';
import { LabView } from './views/lab.tsx';
import { MissionView, MissionsView } from './views/missions.tsx';
import { NewMission } from './views/new.tsx';
import { SettingsView } from './views/settings.tsx';

const NAV = [['colony', 'Colony'], ['missions', 'Missions'], ['agents', 'Agents'], ['laboratory', 'Laboratory'], ['journal', 'Journal'], ['settings', 'Settings']] as const;

function useRoute(): string[] {
  const read = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const [route, set] = useState(read);
  useEffect(() => { const f = () => { set(read()); window.scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return route.length ? route : ['colony'];
}

function App() {
  const s = useStore();
  const [page, id, tab] = useRoute();
  const title = page === 'new' ? 'New mission' : NAV.find(([k]) => k === page)?.[1] ?? 'Colony';
  useEffect(() => { document.title = page === 'colony' ? 'HIVE' : `${title} | HIVE`; }, [title]);
  if (s.status === 'locked') return <Locked />;
  if (!s.settings || !s.runtime) return <p class="boot">{s.status === 'offline' ? 'HIVE is not answering. Start it with "npm start". This page connects by itself.' : 'Waking the colony…'}</p>;
  const r = s.runtime;
  return <>
    <a class="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
    <header class="top">
      <a class="brand" href="#/colony" aria-label="HIVE, back to the colony"><img src="/icon.svg" width="30" height="30" alt="" /><span>HIVE</span></a>
      <nav aria-label="Main">{NAV.map(([key, label]) => <a key={key} href={`#/${key}`} aria-current={page === key ? 'page' : undefined}>{label}</a>)}</nav>
      <div class="top-end">
        {r.halted
          ? <Button icon="play" kind="main" onClick={() => attempt(() => post('/emergency-clear'), 'The colony can work again. Paused missions wait for you.')}>Lift emergency stop</Button>
          : <Button icon="stop" kind="plain" class="halt" title="Emergency stop: halts all work at once" aria-label="Stop all work" disabled={!r.activeWorkers && !r.queued && !r.activeModel} onClick={() => attempt(() => post('/emergency-stop'), 'Everything was stopped.')}><b>Stop all</b></Button>}
        {page !== 'new' && <Link to="/new" kind="main" icon="plus">New mission</Link>}
      </div>
    </header>
    {s.status === 'offline' && <div class="strip bad" role="alert"><Icon name="warn" /> The connection to HIVE is lost. Trying again. If HIVE was stopped, run "npm start".</div>}
    {r.halted && <div class="strip bad" role="alert"><Icon name="stop" /> Emergency stop. Nothing runs until you lift it.</div>}
    <main id="main" tabIndex={-1} class={page === 'colony' ? 'full' : 'page'}>
      {page === 'missions' && id ? <MissionView key={id} id={id} tab={tab ?? null} />
        : page === 'missions' ? <MissionsView />
        : page === 'new' ? <NewMission template={id ?? null} />
        : page === 'agents' ? <AgentsView selected={id ?? null} />
        : page === 'laboratory' ? <LabView />
        : page === 'journal' ? <JournalView replay={id ?? null} />
        : page === 'settings' ? <SettingsView />
        : <ColonyView selected={id && tab ? { kind: id === 'agent' ? 'agent' : 'department', id: tab } : null} />}
    </main>
    <div class="toasts" role="status" aria-live="polite">{s.toasts.map((t) => <div key={t.id} class={`toast ${t.tone}`}><Icon name={t.tone === 'good' ? 'check' : t.tone === 'bad' ? 'warn' : 'bolt'} /><span>{t.text}</span><button type="button" aria-label="Close message" onClick={() => dismiss(t.id)}><Icon name="close" size={10} /></button></div>)}</div>
  </>;
}

function Locked() {
  const [key, setKey] = useState('');
  return <div class="locked"><img src="/icon.svg" width="72" height="72" alt="" /><h1>The gate is closed</h1>
    <p>This browser does not have the access key of your colony. The easiest way in is to run this in the HIVE folder:</p>
    <pre>npm run open</pre>
    <form onSubmit={(e) => { e.preventDefault(); saveKey(key.trim()); location.reload(); }}><label class="field"><span class="field-label">Or paste the key from data/access-key</span><input type="password" autocomplete="off" value={key} onInput={(e) => setKey(e.currentTarget.value)} /></label><Button type="submit" kind="main" disabled={key.trim().length < 20}>Open the gate</Button></form>
  </div>;
}

await takeKey();
// A second click on the link from the terminal brings a key while the page is open.
addEventListener('hashchange', () => { if (/[#&]key=/.test(location.hash)) void takeKey().then(() => location.reload()); });
watch((events) => { if (events && store.settings?.appearance.sound && !document.hidden) chime(events); });
const root = document.getElementById('app')!;
root.textContent = '';
render(<App />, root);
void connect();
