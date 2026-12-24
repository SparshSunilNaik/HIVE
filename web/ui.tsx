import type { ButtonHTMLAttributes, ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Agent, Mission, Outcome, TaskState } from '../src/shared/contracts.ts';
import { ROLES } from '../src/shared/roles.ts';
import { charmOf } from './colony/props.ts';
import { charmUrl, portrait } from './colony/stage.ts';
import { MISSION_STATES, MODES, OUTCOMES, TASK_STATES } from './text.ts';

/** Interface icons on a 9 by 9 grid, in the same hand as the colony. */
const GLYPHS = {
  plus: '....#....|....#....|....#....|....#....|#########|....#....|....#....|....#....|....#....',
  minus: '.........|.........|.........|.........|#########|.........|.........|.........|.........',
  home: '....#....|...###...|..##.##..|.##...##.|##.....##|.#.....#.|.#.###.#.|.#.#.#.#.|.###.###.',
  close: '#.......#|##.....##|.##...##.|..##.##..|...###...|..##.##..|.##...##.|##.....##|#.......#',
  play: '..#......|..###....|..#####..|..#######|..#######|..#######|..#####..|..###....|..#......',
  pause: '.###.###.|.###.###.|.###.###.|.###.###.|.###.###.|.###.###.|.###.###.|.###.###.|.###.###.',
  stop: '.........|.#######.|.#######.|.#######.|.#######.|.#######.|.#######.|.#######.|.........',
  step: '#....##..|##...##..|###..##..|####.##..|#######..|####.##..|###..##..|##...##..|#....##..',
  back: '....#....|...##....|..##.....|.########|#########|.########|..##.....|...##....|....#....',
  search: '..###....|.#...#...|#.....#..|#.....#..|#.....#..|.#...##..|..###.##.|.......##|........#',
  list: '##.######|##.######|.........|##.######|##.######|.........|##.######|##.######|.........',
  map: '.##...##.|####.####|#..###..#|#...#...#|#...#...#|#...#...#|##..#..##|.######..|...##....',
  down: '....#....|....#....|....#....|.#..#..#.|.##.#.##.|..#####..|...###...|....#....|#########',
  check: '.........|........#|.......##|......##.|#....##..|##..##...|.####....|..##.....|.........',
  warn: '....#....|...###...|...#.#...|..##.##..|..##.##..|.###.###.|.#######.|####.####|#########',
  clock: '..#####..|.#.....#.|#...#...#|#...#...#|#...##..#|#.......#|#.......#|.#.....#.|..#####..',
  replay: '..#####.#|.#.....##|#.....###|#........|#........|#........|#.......#|.#.....#.|..#####..',
  people: '..##.....|.####.##.|.####.###|..##..##.|.####....|######.##|######.##|######.##|.........',
  bolt: '.....##..|....##...|...##....|..######.|.######..|....##...|...##....|..##.....|.##......',
  trash: '...###...|.#######.|.........|.#######.|.#.#.#.#.|.#.#.#.#.|.#.#.#.#.|.#.#.#.#.|.#######.',
  chevron: '.........|.........|#.......#|##.....##|.##...##.|..##.##..|...###...|....#....|.........',
} as const;
export type Glyph = keyof typeof GLYPHS;
export function Icon({ name, size = 14 }: { name: Glyph; size?: number }) {
  const d = useMemo(() => GLYPHS[name].split('|').map((row, y) => [...row.matchAll(/#+/g)].map((m) => `M${m.index} ${y}h${m[0].length}v1h-${m[0].length}z`).join('')).join(''), [name]);
  return <svg class="icon" width={size} height={size} viewBox="0 0 9 9" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d={d} /></svg>;
}

export function Button({ icon, kind = 'quiet', children, ...rest }: { icon?: Glyph; kind?: 'main' | 'quiet' | 'plain' | 'danger'; children?: ComponentChildren } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...rest} class={`button ${kind} ${children ? '' : 'square'} ${rest.class ?? ''}`}>{icon && <Icon name={icon} />}{children && <span>{children}</span>}</button>;
}
export function Link({ to, kind, icon, children }: { to: string; kind?: 'main' | 'quiet' | 'plain'; icon?: Glyph; children: ComponentChildren }) {
  return <a href={`#${to}`} class={kind ? `button ${kind}` : 'link'}>{icon && <Icon name={icon} />}<span>{children}</span></a>;
}

export function Portrait({ agent, size = 44 }: { agent: Pick<Agent, 'seed' | 'role' | 'customRole'>; size?: number }) {
  return <img class="portrait" src={portrait(agent.seed, agent.role, agent.customRole)} width={size} height={size} alt="" />;
}

export const Tag = ({ tone = 'plain', children, title }: { tone?: string; children: ComponentChildren; title?: string }) => <span class={`tag ${tone}`} title={title}>{children}</span>;
export const ModeTag = ({ mode }: { mode: Mission['mode'] }) => <Tag tone={mode === 'simulation' ? 'sim' : mode === 'live' ? 'live' : 'code'} title={MODES[mode].about}>{MODES[mode].label}</Tag>;
const TASK_TONE: Record<TaskState, string> = { pending: 'plain', ready: 'info', awaiting_approval: 'warn', running: 'busy', retry_wait: 'warn', succeeded: 'good', failed: 'bad', cancelled: 'plain', blocked: 'bad' };
export const taskTone = (s: TaskState): string => TASK_TONE[s];
export const TaskTag = ({ state }: { state: TaskState }) => <Tag tone={TASK_TONE[state]}>{TASK_STATES[state]}</Tag>;
const MISSION_TONE: Record<Mission['state'], string> = { planning: 'busy', planned: 'info', running: 'busy', paused: 'warn', completed: 'good', failed: 'bad', cancelled: 'plain' };
export const MissionTag = ({ state }: { state: Mission['state'] }) => <Tag tone={MISSION_TONE[state]}>{MISSION_STATES[state]}</Tag>;
export const OutcomeTag = ({ outcome }: { outcome: Outcome }) => <Tag tone={OUTCOMES[outcome].tone} title={OUTCOMES[outcome].about}>{OUTCOMES[outcome].label}</Tag>;

export function Bar({ done, failed = 0, running = 0, total, label }: { done: number; failed?: number; running?: number; total: number; label: string }) {
  const part = (n: number) => ({ width: `${total ? (n / total) * 100 : 0}%` });
  return <div class="bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}><i class="done" style={part(done)} /><i class="run" style={part(running)} /><i class="fail" style={part(failed)} /></div>;
}

export function Field({ label, hint, error, children }: { label: string; hint?: ComponentChildren; error?: string | null; children: ComponentChildren }) {
  return <label class="field"><span class="field-label">{label}</span>{hint && <span class="hint">{hint}</span>}{children}{error && <span class="error" role="alert">{error}</span>}</label>;
}
export function Switch({ label, hint, checked, onChange, disabled }: { label: string; hint?: ComponentChildren; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <label class="switch"><input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.currentTarget.checked)} /><i aria-hidden="true" /><span>{label}{hint && <small>{hint}</small>}</span></label>;
}
/** A number that is sent when the field is left, not at every key. */
export function NumberField({ label, hint, value, min, max, onCommit, unit }: { label: string; hint?: ComponentChildren; value: number; min: number; max: number; onCommit: (n: number) => void; unit?: string }) {
  const [text, setText] = useState(String(value));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setText(String(value)); setError(null); }, [value]);
  const commit = () => {
    const n = Number(text);
    if (!Number.isInteger(n) || n < min || n > max) { setError(`Enter a whole number from ${min.toLocaleString('en-US')} to ${max.toLocaleString('en-US')}.`); return; }
    setError(null);
    if (n !== value) onCommit(n);
  };
  return <Field label={label} hint={hint} error={error}><span class="with-unit"><input type="number" inputMode="numeric" min={min} max={max} value={text} aria-invalid={!!error} onInput={(e) => setText(e.currentTarget.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />{unit && <span>{unit}</span>}</span></Field>;
}
export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; about?: string }[]; onChange: (v: T) => void }) {
  const name = useMemo(() => `c${Math.random().toString(36).slice(2)}`, []);
  return <fieldset class="choice"><legend>{label}</legend><div>{options.map((o) => <label key={o.value} title={o.about}><input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} /><span>{o.label}</span></label>)}</div></fieldset>;
}

export function Dialog({ title, onClose, children, actions }: { title: string; onClose: () => void; children: ComponentChildren; actions: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} class="dialog" aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}><div><h2>{title}</h2>{children}<div class="actions">{actions}</div></div></dialog>;
}

export const Empty = ({ title, children }: { title: string; children?: ComponentChildren }) => <div class="empty"><h2>{title}</h2>{children}</div>;

/** Draws only the rows that can be seen. */
export function Rows<T>({ items, height, render, label, empty }: { items: T[]; height: number; render: (item: T, i: number) => ComponentChildren; label: string; empty: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, h: 600 });
  useEffect(() => {
    const el = ref.current!;
    const read = () => setView({ top: el.scrollTop, h: el.clientHeight });
    read();
    el.addEventListener('scroll', read, { passive: true });
    const o = new ResizeObserver(read);
    o.observe(el);
    return () => { el.removeEventListener('scroll', read); o.disconnect(); };
  }, []);
  const from = Math.max(0, Math.floor(view.top / height) - 6);
  const to = Math.min(items.length, Math.ceil((view.top + view.h) / height) + 6);
  return <div class="rows" ref={ref} tabIndex={0} role="region" aria-label={label}>{items.length === 0 ? empty : <ul style={{ height: `${items.length * height}px` }}>{items.slice(from, to).map((item, i) => <li key={from + i} style={{ top: `${(from + i) * height}px`, height: `${height}px` }} aria-setsize={items.length} aria-posinset={from + i + 1}>{render(item, from + i)}</li>)}</ul>}</div>;
}

/** The same small companion that sits next to the agent in the colony. */
export function Charm({ task, size = 22 }: { task: Parameters<typeof charmOf>[0]; size?: number }) {
  const kind = charmOf(task);
  return kind ? <img class="charm" src={charmUrl(kind)} width={size} height={size} alt="" /> : null;
}

export const roleLabel = (a: Pick<Agent, 'role' | 'customRole'>, roles: { id: string; name: string }[]): string => (a.customRole && roles.find((r) => r.id === a.customRole)?.name) || ROLES[a.role].label;

// ── Markdown ─────────────────────────────────────────────────────────────

/**
 * A small Markdown reader. It builds page elements and never HTML text, so nothing a model writes can become markup.
 * Links are shown as text, and pictures are not loaded.
 */
export function Markdown({ text }: { text: string }) {
  return <div class="md">{useMemo(() => blocks(text.replace(/\r/g, '').split('\n')), [text])}</div>;
}
function inline(s: string): ComponentChildren[] {
  // The pattern below can be slow on very long lines with many open brackets.
  if (s.length > 6000) return [s];
  const out: ComponentChildren[] = [];
  const pattern = /`([^`]+)`|\*\*([^*]+(?:\*[^*]+)*)\*\*|__([^_]+)__|\*([^*\s][^*]*)\*|!?\[([^\]]*)\]\(([^)\s]+)\)/g;
  let last = 0;
  for (const m of s.matchAll(pattern)) {
    if (m.index > last) out.push(s.slice(last, m.index));
    if (m[1] !== undefined) out.push(<code>{m[1]}</code>);
    else if (m[2] !== undefined || m[3] !== undefined) out.push(<strong>{inline((m[2] ?? m[3])!)}</strong>);
    else if (m[4] !== undefined) out.push(<em>{m[4]}</em>);
    else out.push(m[5] ? `${m[5]} (${m[6]})` : m[6]);
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}
function blocks(lines: string[], depth = 0): ComponentChildren[] {
  // Text from a model may nest without end.
  if (depth > 8) return [<p>{lines.join(' ')}</p>];
  const out: ComponentChildren[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    let m: RegExpExecArray | null;
    if (!line.trim()) { i++; continue; }
    if ((m = /^\s*(```|~~~)/.exec(line))) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith(m[1]!)) body.push(lines[i++]!);
      i++;
      out.push(<pre tabIndex={0}><code>{body.join('\n')}</code></pre>);
    } else if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) {
      const H = (['h2', 'h3', 'h4', 'h5', 'h5', 'h5'] as const)[m[1]!.length - 1]!;
      out.push(<H>{inline(m[2]!.replace(/\s#+$/, ''))}</H>);
      i++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push(<hr />); i++; }
    else if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i]!)) body.push(lines[i++]!.replace(/^\s*>\s?/, ''));
      out.push(<blockquote>{blocks(body, depth + 1)}</blockquote>);
    } else if (line.includes('|') && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.includes('|')) rows.push(cells(lines[i++]!));
      const right = head.map((_, c) => rows.length > 0 && rows.every((r) => !r[c] || /^[-+]?[\d.,]+ ?%?$/.test(r[c]!)));
      out.push(<div class="scroll" tabIndex={0} role="region" aria-label="Table"><table><thead><tr>{head.map((h, c) => <th class={right[c] ? 'num' : ''}>{inline(h)}</th>)}</tr></thead><tbody>{rows.map((r) => <tr>{head.map((_, c) => <td class={right[c] ? 'num' : ''}>{inline(r[c] ?? '')}</td>)}</tr>)}</tbody></table></div>);
    } else if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const base = /^\s*/.exec(line)![0].length;
      const ordered = /^\s*\d/.test(line);
      const items: string[][] = [];
      while (i < lines.length) {
        const l = lines[i]!;
        const indent = /^\s*/.exec(l)![0].length;
        const item = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(l);
        if (item && indent <= base + 1) { if (/^\s*\d/.test(l) !== ordered) break; items.push([item[2]!]); }
        else if (l.trim() && (indent > base || (items.length && !/^(#|>|```)/.test(l.trim()) && lines[i - 1]!.trim()))) items.at(-1)!.push(l.slice(Math.min(indent, base + 2)));
        else if (!l.trim() && /^\s+\S/.test(lines[i + 1] ?? '') && /^\s*/.exec(lines[i + 1]!)![0].length > base) items.at(-1)!.push('');
        else if (!l.trim() && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i + 1] ?? '') && /^\s*\d/.test(lines[i + 1]!) === ordered) { /* a loose list goes on */ }
        else break;
        i++;
      }
      const L = ordered ? 'ol' : 'ul';
      out.push(<L>{items.map((it) => <li>{it.length === 1 ? inline(it[0]!) : [...inline(it[0]!), ...blocks(it.slice(1), depth + 1)]}</li>)}</L>);
    } else {
      const body = [line];
      i++;
      while (i < lines.length && lines[i]!.trim() && !/^\s*(#{1,6}\s|>|```|~~~|[-*+]\s|\d+[.)]\s)/.test(lines[i]!)) body.push(lines[i++]!);
      out.push(<p>{body.flatMap((l, n) => (n ? [/ {2}$/.test(body[n - 1]!) ? <br /> : ' ', ...inline(l.trim())] : inline(l.trim())))}</p>);
    }
  }
  return out;
}
