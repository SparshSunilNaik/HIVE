import { useEffect, useMemo, useRef } from 'preact/hooks';
import type { RoleId, Task, TaskState } from '../src/shared/contracts.ts';
import { ROLES } from '../src/shared/roles.ts';
import { TASK_STATES } from './text.ts';
import { taskTone } from './ui.tsx';

type Item = Pick<Task, 'id' | 'key' | 'title' | 'role' | 'dependsOn' | 'state' | 'replacedBy' | 'attempt'>;
interface Node { id: string; col: number; row: number; title: string; role: RoleId; tasks: Item[] }
const W = 206; const H = 54; const GX = 58; const GY = 14;

/** Tasks from left to right in the order they can run. Many similar tasks at the same depth share one box. */
export function Graph({ tasks, selected, onSelect }: { tasks: Item[]; selected: string | null; onSelect: (id: string) => void }) {
  const shape = tasks.map((t) => `${t.id}${t.dependsOn}${t.replacedBy}`).join();
  const { nodes, edges, cols, rows } = useMemo(() => layout(tasks), [shape]);
  const now = new Map(tasks.map((t) => [t.id, t]));
  const width = cols * (W + GX) - GX; const height = rows * (H + GY) - GY;
  const x = (n: Node) => n.col * (W + GX);
  const y = (n: Node) => { const size = nodes.filter((o) => o.col === n.col).length; return n.row * (H + GY) + ((rows - size) * (H + GY)) / 2; };
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = box.current?.querySelector<HTMLElement>('[aria-pressed=true]'); const g = box.current; if (el && g && (el.offsetLeft < g.scrollLeft || el.offsetLeft + W > g.scrollLeft + g.clientWidth)) g.scrollLeft = el.offsetLeft - (g.clientWidth - W) / 2; }, [selected]);
  const near = selected ? nodes.find((n) => n.tasks.some((t) => t.id === selected))?.id : null;
  return <div class="graph" ref={box} tabIndex={0} role="region" aria-label="Task graph, from first to last"><div style={{ width: `${width}px`, height: `${height}px` }}>
    <svg width={width} height={height} aria-hidden="true">{edges.map(([a, b]) => {
      const x1 = x(a) + W; const y1 = y(a) + H / 2; const x2 = x(b); const y2 = y(b) + H / 2; const mid = x2 - GX / 2;
      return <path key={`${a.id}${b.id}`} class={near === a.id || near === b.id ? 'near' : ''} d={`M${x1} ${y1}H${mid}V${y2}H${x2 - 5}`} />;
    })}{edges.length > 0 && nodes.filter((n) => n.col > 0).map((n) => <path key={n.id} class="tip" d={`M${x(n) - 7} ${y(n) + H / 2 - 4}l6 4l-6 4z`} />)}</svg>
    {nodes.map((n) => {
      const list = n.tasks.map((t) => now.get(t.id) ?? t);
      const place = { left: `${x(n)}px`, top: `${y(n)}px`, width: `${W}px`, height: `${H}px` };
      if (list.length === 1) { const t = list[0]!; return <button type="button" key={n.id} style={place} class={`node ${taskTone(t.state)} ${t.replacedBy ? 'old' : ''}`} aria-pressed={selected === t.id} onClick={() => onSelect(t.id)}><b>{t.title}</b><small>{ROLES[t.role].label}, {t.replacedBy ? 'replaced' : TASK_STATES[t.state].toLowerCase()}</small></button>; }
      const states = new Map<TaskState, number>();
      for (const t of list) states.set(t.state, (states.get(t.state) ?? 0) + 1);
      const next = list.find((t) => ['running', 'awaiting_approval', 'retry_wait', 'failed'].includes(t.state)) ?? list[0]!;
      const tone = states.has('failed') ? 'bad' : states.has('running') ? 'busy' : states.size === 1 ? taskTone(list[0]!.state) : 'plain';
      return <button type="button" key={n.id} style={place} class={`node many ${tone}`} aria-pressed={near === n.id} onClick={() => onSelect(next.id)}><b>{list.length} tasks for {ROLES[n.role].plural.toLowerCase()}</b><small>{[...states].map(([k, v]) => `${v} ${TASK_STATES[k].toLowerCase()}`).join(', ')}</small></button>;
    })}
  </div></div>;
}

function layout(tasks: Item[]) {
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  const depth = new Map<string, number>();
  const of = (t: Item): number => {
    const known = depth.get(t.key);
    if (known !== undefined) return known;
    depth.set(t.key, 0);
    const d = Math.max(-1, ...t.dependsOn.map((k) => { const p = byKey.get(k); return p ? of(p) : -1; })) + 1;
    depth.set(t.key, d);
    return d;
  };
  for (const t of tasks) of(t);
  const columns = new Map<number, Item[]>();
  for (const t of tasks) columns.set(depth.get(t.key)!, [...(columns.get(depth.get(t.key)!) ?? []), t]);
  const nodes: Node[] = [];
  const owner = new Map<string, Node>();
  for (const [col, list] of [...columns].sort((a, b) => a[0] - b[0])) {
    const roles = new Map<RoleId, Item[]>();
    for (const t of list) roles.set(t.role, [...(roles.get(t.role) ?? []), t]);
    let row = 0;
    const add = (items: Item[]) => { const n: Node = { id: items[0]!.id, col, row: row++, title: items[0]!.title, role: items[0]!.role, tasks: items }; nodes.push(n); for (const t of items) owner.set(t.key, n); };
    for (const items of roles.values()) if (items.length > 8) add(items); else for (const t of items) add([t]);
  }
  const seen = new Set<string>();
  const edges: [Node, Node][] = [];
  for (const t of tasks) for (const k of t.dependsOn) { const a = owner.get(k); const b = owner.get(t.key)!; if (a && a !== b && !seen.has(a.id + b.id)) { seen.add(a.id + b.id); edges.push([a, b]); } }
  return { nodes, edges, cols: Math.max(1, ...nodes.map((n) => n.col + 1)), rows: Math.max(1, ...nodes.map((n) => n.row + 1)) };
}
