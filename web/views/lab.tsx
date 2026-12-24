import { useEffect, useState } from 'preact/hooks';
import type { ConditionResult, Experiment, SuiteInfo } from '../../src/shared/lab.ts';
import { get, post } from '../api.ts';
import { attempt, watch } from '../store.ts';
import { count, duration, when } from '../text.ts';
import { Button, Empty, Icon, ModeTag, Tag } from '../ui.tsx';

export function LabView() {
  const [data, setData] = useState<{ suites: SuiteInfo[]; experiments: Experiment[] } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = () => attempt(() => get('/lab')).then((v) => v && setData(v));
  const running = data?.experiments.find((e) => e.state === 'running');
  useEffect(() => { void load(); return watch((events) => { if (!events || events.some((e) => e.type.startsWith('experiment.'))) void load(); }); }, []);
  useEffect(() => { if (!running) return; const t = setInterval(load, 1500); return () => clearInterval(t); }, [running?.id]);
  if (!data) return <p class="hint">Loading…</p>;
  const shown = data.experiments.find((e) => e.id === open) ?? data.experiments[0];
  const start = (suite: string) => attempt(() => post<Experiment>('/lab', { suite })).then((v) => { if (v) { setOpen(v.id); void load(); } });
  return <>
    <div class="head"><div><h1>Laboratory</h1><p class="lead">Is a swarm worth it? Run the same work with one agent and with many, and compare. The colony takes no new tasks while an experiment runs.</p></div></div>
    <ul class="suites">{data.suites.map((v) => <li key={v.id}><h2>{v.title}</h2><p>{v.summary}</p><div class="tags"><ModeTag mode={v.mode} /><Tag>{v.repeats > 1 ? `${v.repeats} repeats` : 'Runs once'}</Tag></div><p class="hint">{v.about}</p><Button icon="play" disabled={!!running} onClick={() => start(v.id)}>Run</Button></li>)}</ul>
    {!shown ? <Empty title="No experiments yet"><p>The first one takes less than a minute.</p></Empty> : <div class="lab">
      <Report e={shown} suite={data.suites.find((v) => v.id === shown.suite)} onCancel={() => attempt(() => post('/lab/cancel'), 'The experiment was cancelled.').then(load)} />
      {data.experiments.length > 1 && <section><h2>Earlier experiments</h2><ul class="history">{data.experiments.map((e) => <li key={e.id}><button type="button" class="link" aria-pressed={e.id === shown.id} onClick={() => setOpen(e.id)}>{e.title}</button><small>{when(e.createdAt)}{e.state !== 'completed' ? `, ${e.state}` : ''}</small></li>)}</ul></section>}
    </div>}
  </>;
}

function Report({ e, suite, onCancel }: { e: Experiment; suite: SuiteInfo | undefined; onCancel: () => void }) {
  const r = e.results;
  const quality = ['packing', 'reading', 'coding'].includes(e.suite);
  return <section class="report" aria-label={e.title}>
    <div class="head"><h2>{e.title}</h2>{e.state === 'running' && <Button icon="stop" onClick={onCancel}>Cancel</Button>}</div>
    <p class="hint">{when(e.createdAt)}{e.model ? `, with ${e.model}` : ''}. {suite?.measures}. {e.repeats > 1 ? `Times are the median of ${e.repeats} repeats, and the thin line shows the fastest and the slowest.` : 'Each condition ran once, so small differences mean little.'}</p>
    {e.state === 'running' && <p class="note" role="status"><Icon name="clock" /> Measuring. {Math.round(e.progress * 100)}% of the conditions are done.</p>}
    {e.error && <p class="note bad">{e.error}</p>}
    {r.length > 0 && <>
      {quality && <Bars title="Correct answers" rows={r} value={(c) => c.correct} max={Math.max(...r.map((c) => c.jobs))} text={(c) => `${c.correct} of ${c.jobs}`} />}
      <Bars title={quality ? 'Time for all problems' : 'Time to finish'} rows={r} value={(c) => c.wallMs} range={(c) => [c.minMs, c.maxMs]} max={Math.max(...r.map((c) => c.maxMs))} text={(c) => duration(c.wallMs)} />
      {e.findings.length > 0 && <div class="findings"><h3>What this shows</h3><ul>{e.findings.map((f) => <li key={f}>{f}</li>)}</ul></div>}
      <div class="scroll" tabIndex={0} role="region" aria-label="All measurements"><table><thead><tr><th>Condition</th><th class="num">Agents</th><th class="num">Workers</th><th class="num">Tasks</th><th class="num">Retries</th><th class="num">Messages</th><th class="num">Model calls</th>{r.some((c) => c.toolRuns) && <th class="num">Tool runs</th>}<th class="num">Tokens</th><th class="num">Processor time</th><th class="num">Most at once</th></tr></thead><tbody>{r.map((c) => <tr key={c.id}><td><b>{c.label}</b><small>{c.note}</small></td><td class="num">{c.agents}</td><td class="num">{c.workers}</td><td class="num">{count(c.tasks)}</td><td class="num">{count(c.retries)}</td><td class="num">{count(c.messages)}</td><td class="num">{count(c.modelCalls)}</td>{r.some((v) => v.toolRuns) && <td class="num">{count(c.toolRuns ?? 0)}</td>}<td class="num">{count(c.tokens)}</td><td class="num">{duration(c.cpuMs)}</td><td class="num">{c.peakWorkers}</td></tr>)}</tbody></table></div>
    </>}
  </section>;
}

function Bars({ title, rows, value, range, max, text }: { title: string; rows: ConditionResult[]; value: (c: ConditionResult) => number; range?: (c: ConditionResult) => [number, number]; max: number; text: (c: ConditionResult) => string }) {
  const w = (n: number) => `${max ? (n / max) * 100 : 0}%`;
  return <figure class="bars"><figcaption>{title}</figcaption><ul>{rows.map((c) => { const [lo, hi] = range?.(c) ?? [0, 0]; return <li key={c.id}><span>{c.label}<small>{c.note}</small></span><div aria-hidden="true"><i style={{ width: w(value(c)) }} />{hi > lo && <u style={{ left: w(lo), width: w(hi - lo) }} />}</div><b>{text(c)}</b></li>; })}</ul></figure>;
}
