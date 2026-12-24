import type { DepartmentId, HiveEvent, RoleId, Settings } from '../../src/shared/contracts.ts';
import { hash32 } from '../../src/shared/random.ts';
import { DEPARTMENTS, ROLES } from '../../src/shared/roles.ts';
import type { TaskView, World as State } from '../state.ts';
import { CELL_H, CELL_W, FEET, FRAMES, OUTFITS, drawPerson, lookOf, type Frame, type Look } from './people.ts';
import { CHARMS, cat, charmOf, duck, icon, type Charm, type Icon } from './props.ts';
import { Px, shade } from './px.ts';
import { CAMPUS, GRID, TILE, WORLD, buildWorld, type Spot, type Station, type World } from './world.ts';

const W = WORLD.w * TILE;
const H = WORLD.h * TILE;
const CELL = 8;
const FRAME_INDEX = Object.fromEntries(FRAMES.map((f, i) => [f, i])) as Record<Frame, number>;
const ACCENTS = ['#ffd36b', '#8ce0d0', '#ffb0c0', '#c8b0f8', '#b8f090'];

interface Actor {
  id: string; name: string; role: RoleId; look: Look; tile: number;
  x: number; y: number; path: number[]; speed: number; dir: 'down' | 'up' | 'side'; flip: boolean; moving: boolean; phase: number;
  goal: 'idle' | 'work' | 'deliver'; home: Spot; spot: Spot | null; station: { key: string; at: Station } | null;
  /** A task that is really running now. Work frames appear only while this is set. */
  task: string | null; carry: boolean; trips: Trip[]; after: (() => void) | null;
  bubble: { text: string; until: number } | null; sign: { kind: Icon; until: number } | null; cheerUntil: number; leaveAt: number; restlessAt: number;
}
interface Trip { from: DepartmentId; to: DepartmentId; toAgent: string | null; carried: boolean }

export interface Pick { kind: 'agent' | 'department'; id: string }
export interface StageOptions { onPick: (p: Pick | null) => void; onHover?: (p: Pick | null) => void; onZoom?: (scale: number) => void; /** Part of a longer page: the wheel scrolls that page, and zooms only together with a key. */ inPage?: boolean }

/**
 * Draws the colony. It only listens: it receives recorded events and shows them, and nothing here can delay or
 * change the work itself.
 */
export class Stage {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly options: StageOptions;
  readonly world: World = shared();
  private actors = new Map<string, Actor>();
  private order: Actor[] = [];
  private state: State | null = null;
  private atlas: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }[] = [];
  private tiles = 0;
  private bakes = 0;
  private icons = new Map<Icon, HTMLCanvasElement>();
  private creatures = { cat: { x: 0, y: 0, tx: 0, ty: 0, rest: 0, flip: false } };
  private cam = { x: 0, y: 0, scale: 1.5 };
  private fitted = true;
  private view = { w: 0, h: 0, dpr: 1 };
  private raf = 0;
  private last = 0;
  private now = 0;
  private dirty = true;
  private taken = new Set<Spot>();
  private stationsTaken = new Map<string, string>();
  private queue = new Map<DepartmentId, { waiting: number; running: number; approval: number; later: number }>();
  private teams = new Map<DepartmentId, number>();
  private confetti: { x: number; y: number; vx: number; vy: number; c: string; until: number }[] = [];
  private courierTurn = 0;
  private lightmap: HTMLCanvasElement | null = null;
  private drag: { x: number; y: number; cx: number; cy: number; moved: boolean; id: number } | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinch = 0;
  private hover: Pick | null = null;
  private resize: ResizeObserver;
  private cleanup: (() => void)[] = [];
  selected: Pick | null = null;
  dim: ((id: string) => boolean) | null = null;
  settings: Settings['appearance'] = { time: 'auto', animation: 'full', bubbles: true, nameplates: false, sound: false };
  /** Screen space at the top and bottom that other parts of the page cover. */
  inset = { top: 0, bottom: 0 };
  timeScale = 1;
  /** Measured, for the performance report. */
  stats = { frames: 0, ms: 0, worst: 0 };
  private resting = false;
  /** Draws nothing while the canvas is out of sight. */
  get asleep(): boolean { return this.resting; }
  set asleep(v: boolean) { if (v === this.resting) return; this.resting = v; if (!v) { this.last = 0; this.wake(); } }

  constructor(canvas: HTMLCanvasElement, options: StageOptions) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.options = options;
    this.resize = new ResizeObserver(() => this.measure());
    this.resize.observe(canvas);
    this.listen();
    const c = this.creatures.cat; const p = this.world.perch;
    Object.assign(c, { x: p.x, y: p.y, tx: p.x, ty: p.y });
    this.measure();
    const visible = () => { if (!document.hidden) { this.last = 0; this.wake(); } };
    document.addEventListener('visibilitychange', visible);
    this.cleanup.push(() => document.removeEventListener('visibilitychange', visible));
    void document.fonts?.load('15px Jersey').then(() => this.wake());
    this.wake();
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.slow);
    this.raf = -1;
    this.resize.disconnect();
    for (const f of this.cleanup) f();
  }

  // ── What the colony shows ──────────────────────────────────────────────

  /** Puts everyone where the state says they are, without walking. Used at the start, after a seek and when agents change. */
  snap(state: State): void {
    this.state = state;
    const old = this.actors;
    this.actors = new Map();
    this.taken.clear();
    this.stationsTaken.clear();
    this.confetti = [];
    const homes = new Map<DepartmentId, number>();
    let next = 0;
    for (const a of state.agents.values()) {
      const dept = ROLES[a.role].department;
      const n = homes.get(dept) ?? 0;
      homes.set(dept, n + 1);
      const post = this.world.posts[dept][n];
      const home = post ?? this.world.spots[Math.min(next++, this.world.spots.length - 1)]!;
      const before = old.get(a.id);
      const accent = a.customRole ? ACCENTS[hash32(a.customRole) % ACCENTS.length]! : null;
      const actor: Actor = {
        id: a.id, name: a.name, role: a.role, look: before && before.look.accent === accent ? before.look : lookOf(a.seed, a.role, accent), tile: before && before.look.accent === accent ? before.tile : -1,
        x: home.x, y: home.y, path: [], speed: 40, dir: 'down', flip: hash32(a.id) % 2 === 0, moving: false, phase: hash32(a.id) % 1000, goal: 'idle', home, spot: home, station: null,
        task: null, carry: false, trips: [], after: null, bubble: null, sign: null, cheerUntil: 0, leaveAt: 0, restlessAt: this.now + 3000 + (hash32(a.id) % 24_000),
      };
      this.taken.add(home);
      this.actors.set(a.id, actor);
      const taskId = state.work.get(a.id);
      if (taskId) { this.toWork(actor, state.tasks.get(taskId)?.role ?? 'planner', taskId); const s = actor.station!; actor.x = s.at.x; actor.y = s.at.y; actor.path = []; actor.moving = false; }
    }
    this.order = [...this.actors.values()];
    this.teams = homes;
    this.recount();
    this.wake();
  }

  /** Shows one event. `state` already contains its effect. */
  show(e: HiveEvent, state: State): void {
    this.state = state;
    const actor = e.agentId ? this.actors.get(e.agentId) : undefined;
    const task = e.taskId ? state.tasks.get(e.taskId) : undefined;
    switch (e.type) {
      case 'plan.started': if (actor) { this.toWork(actor, 'planner', e.missionId!); this.say(actor, 'A new objective!'); } break;
      case 'plan.ended': if (actor) { this.done(actor, 'check'); this.say(actor, 'The plan is ready.'); } break;
      case 'task.assigned':
        if (!actor || !task) break;
        this.toWork(actor, task.role, task.id);
        this.say(actor, e.data.attempt > 1 ? 'Second try!' : e.data.standIn ? 'I can stand in!' : 'New assignment!');
        break;
      case 'task.started': if (actor && task) { const line = STARTED[task.role]; if (line && hash32(task.id) % 2 === 0) this.say(actor, line, 1400); } break;
      case 'task.succeeded':
        if (!actor) break;
        if (e.data.verdict === 'fail') { this.done(actor, 'stamp'); this.say(actor, 'Found a problem.'); }
        else { this.done(actor, 'check'); this.say(actor, e.data.verdict === 'pass' ? 'This checks out!' : 'Task complete!'); }
        break;
      case 'task.retry': case 'task.failed': if (actor) { this.done(actor, e.type === 'task.retry' ? 'retry' : 'warn'); this.say(actor, e.data.code === 'stalled' ? 'I got stuck.' : e.type === 'task.retry' ? 'That went wrong.' : 'I could not do it.'); } break;
      case 'task.interrupted': case 'task.cancelled': case 'task.discarded': if (actor) this.done(actor, null); break;
      case 'message.delivered': this.deliver(e, state); break;
      case 'mission.completed': this.celebrate(e.missionId!, state); break;
    }
    this.recount();
    this.wake();
  }

  /** Changes that do not move anybody. */
  update(state: State): void { this.state = state; for (const a of state.agents.values()) { const actor = this.actors.get(a.id); if (actor) actor.name = a.name; } this.recount(); this.wake(); }

  private recount(): void {
    this.queue.clear();
    for (const t of this.state?.tasks.values() ?? []) {
      if (t.replacedBy || !['pending', 'ready', 'running', 'awaiting_approval', 'retry_wait'].includes(t.state) || !['running', 'paused'].includes(this.state!.missions.get(t.missionId)?.state ?? '')) continue;
      const d = ROLES[t.role].department;
      let q = this.queue.get(d);
      if (!q) this.queue.set(d, (q = { waiting: 0, running: 0, approval: 0, later: 0 }));
      if (t.state === 'running') q.running++; else if (t.state === 'awaiting_approval') q.approval++; else if (t.state === 'pending') q.later++; else q.waiting++;
    }
  }

  private say(a: Actor, text: string, ms = 2200): void { if (this.settings.bubbles) a.bubble = { text, until: this.now + ms }; }

  private toWork(a: Actor, role: RoleId, taskId: string): void {
    this.leave(a);
    a.task = taskId; a.goal = 'work'; a.leaveAt = 0; a.cheerUntil = 0; a.carry = false; a.trips = []; a.after = null;
    const dept = ROLES[role].department === 'courtyard' ? 'hall' : ROLES[role].department;
    const list = this.world.stations[dept];
    let n = list.findIndex((_, i) => !this.stationsTaken.has(`${dept}:${i}`));
    let at: Station;
    if (n < 0) { n = 1000 + this.stationsTaken.size; const b = this.world.buildings.find((v) => v.id === dept)!; at = { x: b.left + 24 + (hash32(a.id) % (b.w * TILE - 48)), y: b.bottom - 8 - (hash32(a.id) % 5), poses: ['read1', 'read2'], flip: false }; }
    else at = list[n]!;
    a.station = { key: `${dept}:${n}`, at };
    this.stationsTaken.set(a.station.key, a.id);
    this.walk(a, at.x, at.y, 2.4);
  }

  private done(a: Actor, sign: Icon | null): void {
    a.task = null;
    if (sign) a.sign = { kind: sign, until: this.now + 2600 };
    a.leaveAt = this.now + (sign ? 1500 : 200);
  }

  private leave(a: Actor): void {
    if (a.station) this.stationsTaken.delete(a.station.key);
    if (a.spot) this.taken.delete(a.spot);
    a.station = null; a.spot = null;
  }

  private goHome(a: Actor): void {
    this.leave(a);
    a.goal = 'idle'; a.leaveAt = 0; a.carry = false;
    let spot = a.home;
    if (this.taken.has(spot)) spot = this.world.spots.find((s) => !this.taken.has(s)) ?? a.home;
    a.spot = spot;
    this.taken.add(spot);
    this.walk(a, spot.x, spot.y, 6);
    a.restlessAt = this.now + 8000 + Math.random() * 25_000;
  }

  /** A trip stands for a recorded message that carries a result. Assignments are only spoken. */
  private deliver(e: HiveEvent, state: State): void {
    if (!e.data.artifact && e.data.kind !== 'completion') return;
    const from = state.tasks.get(e.data.fromTask)?.role;
    const to = state.tasks.get(e.taskId!)?.role;
    const trip: Trip = { from: e.data.kind === 'completion' ? 'archive' : from ? ROLES[from].department : 'hall', to: e.data.kind === 'completion' ? 'hall' : to ? ROLES[to].department : 'hall', toAgent: e.data.to, carried: false };
    const couriers = this.order.filter((a) => a.role === 'courier');
    let c = e.data.courier ? this.actors.get(e.data.courier) : undefined;
    if (!c || c.trips.length > 1) c = couriers[this.courierTurn++ % Math.max(1, couriers.length)];
    // With many messages at once a courier takes them together. The journal lists every one.
    if (!c || c.trips.length > 2) return;
    c.trips.push(trip);
    if (c.goal !== 'deliver') { this.leave(c); c.goal = 'deliver'; this.say(c, 'Special delivery!'); this.nextLeg(c); }
  }

  private nextLeg(a: Actor): void {
    const trip = a.trips[0];
    if (!trip) { this.goHome(a); return; }
    const door = (d: DepartmentId) => { const b = this.world.buildings.find((v) => v.id === d); if (!b) return this.world.doors.courtyard; const x = this.world.doors[d].x; return b.north ? { x: x + 10, y: b.floorTop + 12 } : { x, y: b.bottom - 8 }; };
    if (!trip.carried) { const p = door(trip.from); this.walk(a, p.x, p.y, 2); a.after = () => { trip.carried = true; a.carry = true; this.nextLeg(a); }; }
    else {
      const target = trip.toAgent ? this.actors.get(trip.toAgent) : undefined;
      const s = target?.station?.at;
      const p = s ? { x: s.x + (s.x % 2 ? 12 : -12), y: s.y + 3 } : door(trip.to);
      this.walk(a, p.x, p.y, 2.4);
      a.after = () => { a.carry = false; a.trips.shift(); if (target) target.sign ??= { kind: 'envelope', until: this.now + 1100 }; this.nextLeg(a); };
    }
  }

  private celebrate(missionId: string, state: State): void {
    const crew = new Set<string>();
    for (const t of state.tasks.values()) if (t.missionId === missionId && t.agentId) crew.add(t.agentId);
    for (const id of crew) { const a = this.actors.get(id); if (a && !a.task) a.cheerUntil = this.now + 3600; }
    if (this.settings.animation !== 'full') return;
    const p = this.world.doors.hall;
    for (let i = 0; i < 70; i++) this.confetti.push({ x: p.x + (Math.random() - 0.5) * 120, y: p.y - 40 - Math.random() * 30, vx: (Math.random() - 0.5) * 50, vy: -40 - Math.random() * 60, c: ['#ffd36b', '#ff8a9c', '#8ce0c0', '#8ac4f8', '#c8a0f0'][i % 5]!, until: this.now + 2200 + Math.random() * 1400 });
  }

  // ── Walking ────────────────────────────────────────────────────────────

  private walk(a: Actor, x: number, y: number, seconds: number): void {
    if (this.settings.animation === 'off') { a.x = x; a.y = y; a.path = []; a.moving = false; const f = a.after; a.after = null; if (f) f(); return; }
    a.path = findPath(this.world.blocked, a.x, a.y, x, y);
    let length = 0;
    let [px, py] = [a.x, a.y];
    for (let i = 0; i < a.path.length; i += 2) { length += Math.hypot(a.path[i]! - px, a.path[i + 1]! - py); [px, py] = [a.path[i]!, a.path[i + 1]!]; }
    // Long ways are walked faster, so that the picture does not fall far behind the work.
    a.speed = Math.max(44, Math.min(230, length / seconds));
    a.moving = a.path.length > 0;
  }

  private step(a: Actor, dt: number): boolean {
    if (a.path.length) {
      let left = a.speed * dt * this.timeScale;
      while (left > 0 && a.path.length) {
        const dx = a.path[0]! - a.x; const dy = a.path[1]! - a.y;
        const d = Math.hypot(dx, dy);
        if (d > 0.5) { if (Math.abs(dx) > Math.abs(dy) * 0.9) { a.dir = 'side'; a.flip = dx < 0; } else a.dir = dy < 0 ? 'up' : 'down'; }
        if (d <= left) { a.x = a.path[0]!; a.y = a.path[1]!; a.path.splice(0, 2); left -= d; } else { a.x += (dx / d) * left; a.y += (dy / d) * left; left = 0; }
      }
      a.phase += dt * Math.max(1, a.speed / 60) * this.timeScale;
      if (!a.path.length) { a.moving = false; a.dir = 'down'; const f = a.after; a.after = null; if (f) f(); }
      return true;
    }
    if (a.leaveAt && this.now > a.leaveAt && !a.task && this.now > a.cheerUntil) this.goHome(a);
    else if (a.goal === 'idle' && this.now > a.restlessAt && this.settings.animation === 'full' && this.actors.size <= 300 && !a.spot?.sit && !this.world.posts.courtyard.includes(a.home)) {
      // A short stroll. It has nothing to do with any task.
      a.restlessAt = this.now + 14_000 + Math.random() * 40_000;
      if (Math.random() < 0.5) { a.flip = !a.flip; a.dir = Math.random() < 0.6 ? 'down' : 'side'; }
      else {
        const pool = this.world.spots.slice(0, Math.max(60, this.actors.size + 30)).filter((s) => !this.taken.has(s));
        const s = pool[Math.floor(Math.random() * pool.length)];
        if (s && !Object.values(this.world.posts).some((p) => p.includes(a.home))) { if (a.spot) this.taken.delete(a.spot); a.spot = s; this.taken.add(s); this.walk(a, s.x, s.y, 14); a.speed = Math.min(a.speed, 46); }
      }
    }
    return false;
  }

  private frame(a: Actor): Frame {
    const t = this.now / 1000 + a.phase;
    if (a.moving) { const i = Math.floor(a.phase * 7) % 4; return i === 1 ? `${a.dir}1` : i === 3 ? `${a.dir}2` : a.dir; }
    if (this.now < a.cheerUntil) return Math.floor(t * 5) % 2 ? 'cheer2' : 'cheer1';
    const still = this.settings.animation === 'off';
    if (a.goal === 'work' && a.station) {
      if (!a.task) return a.sign?.kind === 'warn' || a.sign?.kind === 'retry' ? 'worry' : 'down';
      const typing = a.station.at.poses[0] === 'type1';
      return a.station.at.poses[still ? 0 : Math.floor(t * (typing ? 5 : 0.9)) % 2]!;
    }
    const blink = !still && t % 4.3 < 0.14;
    if (a.spot?.sit) return this.night && a.phase % 3 < 1.4 ? 'nap' : blink ? 'sitBlink' : 'sit';
    if (a.dir === 'side') return 'side';
    return blink ? 'blink' : 'down';
  }

  // ── Loop ───────────────────────────────────────────────────────────────

  private slow: ReturnType<typeof setTimeout> | undefined;
  wake(): void {
    this.dirty = true;
    if (this.raf === 0) { clearTimeout(this.slow); this.raf = requestAnimationFrame(this.tick); }
  }

  private tick = (time: number): void => {
    this.raf = 0;
    if (document.hidden || this.resting) return;
    const dt = this.last ? Math.min(0.1, (time - this.last) / 1000) : 0.016;
    this.last = time;
    this.now = time;
    this.bakes = 0;
    const begin = performance.now();
    let busy = this.confetti.length > 0 || this.dirty;
    this.dirty = false;
    for (const a of this.order) {
      if (this.step(a, dt)) busy = true;
      if (a.bubble && time > a.bubble.until) a.bubble = null;
      if (a.sign && time > a.sign.until) a.sign = null;
      if (time < a.cheerUntil) busy = true;
    }
    if (this.settings.animation === 'full') this.creature(dt);
    this.draw();
    if (this.bakes >= BAKES) busy = true;
    const ms = performance.now() - begin;
    this.stats.frames++; this.stats.ms += ms; this.stats.worst = Math.max(this.stats.worst, ms);
    // Movement gets full speed. A quiet colony is redrawn a few times a second, and a still one not at all.
    if (busy && this.settings.animation !== 'calm') this.raf = requestAnimationFrame(this.tick);
    else {
      const working = this.order.some((a) => a.task || a.bubble || a.sign || a.leaveAt);
      const wait = busy ? 40 : this.settings.animation === 'off' ? (working ? 500 : 0) : this.settings.animation === 'calm' ? 250 : working ? 90 : 140;
      if (wait) this.slow = setTimeout(() => { if (this.raf === 0) this.raf = requestAnimationFrame(this.tick); }, wait);
    }
  };

  private creature(dt: number): void {
    const c = this.creatures.cat;
    const d = Math.hypot(c.tx - c.x, c.ty - c.y);
    if (d > 1) { c.x += ((c.tx - c.x) / d) * 26 * dt; c.y += ((c.ty - c.y) / d) * 26 * dt; c.flip = c.tx < c.x; }
    else if (this.now > c.rest) { c.rest = this.now + 12_000 + Math.random() * 20_000; if (Math.random() < 0.6) { c.tx = this.world.perch.x + (Math.random() - 0.5) * 90; c.ty = this.world.perch.y + (Math.random() - 0.5) * 14; } }
  }

  get night(): boolean {
    if (this.settings.time !== 'auto') return this.settings.time === 'night';
    const h = new Date().getHours();
    return h < 7 || h >= 18;
  }

  // ── Drawing ────────────────────────────────────────────────────────────

  private sprite(a: Actor): boolean {
    if (a.tile >= 0) return true;
    if (this.bakes >= BAKES) return false;
    this.bakes++;
    a.tile = this.tiles++;
    const page = Math.floor(a.tile / PER_PAGE);
    this.atlas[page] ??= sheet(PAGE_W, PAGE_H);
    const { x, y } = cellOf(a.tile);
    FRAMES.forEach((f, i) => { const p = drawPerson(a.look, f); this.atlas[page]!.ctx.putImageData(imageData(p), x + i * CELL_W, y); });
    return true;
  }

  private draw(): void {
    const { ctx, cam, view } = this;
    if (!view.w) return;
    const k = cam.scale * view.dpr;
    const left = Math.round((cam.x - view.w / 2 / cam.scale) * k) / k;
    const top = Math.round((cam.y - view.h / 2 / cam.scale) * k) / k;
    const right = left + view.w / cam.scale; const bottom = top + view.h / cam.scale;
    ctx.setTransform(k, 0, 0, k, -Math.round(left * k), -Math.round(top * k));
    ctx.imageSmoothingEnabled = false;
    const g = images();
    ctx.fillStyle = '#4f8f58';
    ctx.fillRect(left, top, right - left, bottom - top);
    ctx.drawImage(g.ground, 0, 0);
    const still = this.settings.animation === 'off';
    const t = still ? 0 : this.now / 1000;
    this.pond(t);
    const far = cam.scale < 0.95;
    const visible = this.order.filter((a) => a.x > left - 20 && a.x < right + 20 && a.y > top - 4 && a.y < bottom + 34).sort((a, b) => a.y - b.y);
    let i = 0;
    const people = (until: number) => { while (i < visible.length && visible[i]!.y <= until) this.person(visible[i++]!, far); };
    const c = this.creatures.cat;
    let catDrawn = false;
    for (let n = 0; n < this.world.props.length; n++) {
      const p = this.world.props[n]!;
      if (p.x > right || p.x + p.sprite.w < left || p.y > bottom || p.y + p.sprite.h < top) continue;
      people(p.base);
      if (!catDrawn && c.y <= p.base) { catDrawn = true; const walking = Math.hypot(c.tx - c.x, c.ty - c.y) > 1; const im = g.cat[walking ? 2 : Math.floor(t / 1.6) % 2]!; this.flipped(im, c.x - 10, c.y - 14, c.flip); }
      const a = g.at[n]!;
      ctx.drawImage(g.props, a.x, a.y, p.sprite.w, p.sprite.h, p.x, p.y, p.sprite.w, p.sprite.h);
    }
    people(Infinity);
    if (this.night) this.darken(t, still);
    else if (!still && this.settings.animation === 'full') this.butterflies(t);
    for (const f of this.confetti) { const age = 0.016; f.vy += 90 * age; f.x += f.vx * age; f.y += f.vy * age; ctx.fillStyle = f.c; ctx.fillRect(Math.round(f.x), Math.round(f.y), 2, 2); }
    this.confetti = this.confetti.filter((f) => f.until > this.now);
    if (!far) for (const a of visible) if (a.sign || (a.task && !a.moving) || this.waitsForOthers(a)) this.sign(a);

    // Text is drawn at screen size, so that it stays sharp at every zoom.
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    const sx = (x: number) => (x - left) * cam.scale; const sy = (y: number) => (y - top) * cam.scale;
    this.labels(sx, sy);
    if (!far) {
      if (this.settings.nameplates && cam.scale >= 1.4) for (const a of visible) if (!this.dim?.(a.id)) this.plate(a.name.split(' ')[0]!, sx(a.x), sy(a.y + 3), false);
      const sel = this.selected?.kind === 'agent' ? this.actors.get(this.selected.id) : undefined;
      if (sel) this.plate(sel.name, sx(sel.x), sy(sel.y + 3), true);
      const over = this.hover?.kind === 'agent' ? this.actors.get(this.hover.id) : undefined;
      if (over && over !== sel) this.plate(`${over.name}, ${ROLES[over.role].label.toLowerCase()}`, sx(over.x), sy(over.y + 3), true);
      const placed: [number, number, number][] = [];
      const said = new Set<string>();
      for (const a of [...visible].reverse()) if (a.bubble && placed.length < 6 && !said.has(a.bubble.text) && said.add(a.bubble.text)) this.speech(a.bubble.text, sx(a.x), sy(a.y - 29 - (a.sign ? 11 : 0)), placed);
    }
  }

  private flipped(im: CanvasImageSource, x: number, y: number, flip: boolean, w = 20): void {
    const { ctx } = this;
    if (!flip) { ctx.drawImage(im, Math.round(x), Math.round(y)); return; }
    ctx.save(); ctx.translate(Math.round(x) + w, Math.round(y)); ctx.scale(-1, 1); ctx.drawImage(im, 0, 0); ctx.restore();
  }

  private person(a: Actor, far: boolean): void {
    const { ctx } = this;
    const x = Math.round(a.x); const y = Math.round(a.y);
    const faded = this.dim?.(a.id) ?? false;
    if (faded) ctx.globalAlpha = 0.25;
    if (far || !this.sprite(a)) {
      // From far away: a head and a body in the colour of the role.
      const c = OUTFITS[a.role].top;
      ctx.fillStyle = '#3a2438'; ctx.fillRect(x - 5, y - 15, 10, 15);
      ctx.fillStyle = a.look.style === 'scarf' ? a.look.extraColor : a.look.hair; ctx.fillRect(x - 4, y - 14, 8, 4);
      ctx.fillStyle = a.look.skin; ctx.fillRect(x - 4, y - 10, 8, 4);
      ctx.fillStyle = c; ctx.fillRect(x - 4, y - 6, 8, 5);
      if (a.task) { ctx.fillStyle = '#ffd36b'; ctx.fillRect(x - 1, y - 20, 3, 3); }
      ctx.globalAlpha = 1;
      return;
    }
    const f = this.frame(a);
    const sit = f === 'sit' || f === 'sitBlink' || f === 'nap';
    ctx.fillStyle = 'rgba(58, 36, 56, 0.22)';
    if (!sit) { ctx.fillRect(x - 6, y - 1, 12, 2); ctx.fillRect(x - 5, y + 1, 10, 1); }
    if (this.selected?.id === a.id) { ctx.strokeStyle = '#ffd36b'; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(x, y, 10, 4, 0, 0, 7); ctx.stroke(); }
    const { x: cx, y: cy } = cellOf(a.tile);
    const page = this.atlas[Math.floor(a.tile / PER_PAGE)]!.canvas;
    const side = f.startsWith('side') || f.startsWith('look');
    const flip = side && (a.goal === 'work' && a.station && !a.moving ? a.station.at.flip : a.flip);
    const sxx = cx + FRAME_INDEX[f] * CELL_W;
    if (flip) { ctx.save(); ctx.translate(x + CELL_W / 2, y - FEET); ctx.scale(-1, 1); ctx.drawImage(page, sxx, cy, CELL_W, CELL_H, 0, 0, CELL_W, CELL_H); ctx.restore(); }
    else ctx.drawImage(page, sxx, cy, CELL_W, CELL_H, x - CELL_W / 2, y - FEET, CELL_W, CELL_H);
    this.charm(a);
    if (a.carry) ctx.drawImage(this.icon('envelope'), x + (a.dir === 'side' ? (a.flip ? -13 : 0) : -6), y - (a.dir === 'up' ? 13 : 11));
    ctx.globalAlpha = 1;
  }

  private icon(kind: Icon): HTMLCanvasElement {
    let im = this.icons.get(kind);
    if (!im) this.icons.set(kind, (im = toCanvas(icon(kind))));
    return im;
  }

  private sign(a: Actor): void {
    const { ctx } = this;
    const x = Math.round(a.x); const bob = this.settings.animation === 'full' ? Math.round(Math.sin(this.now / 260 + a.phase)) : 0;
    const task = a.task ? this.state?.tasks.get(a.task) : undefined;
    const kind = a.sign?.kind ?? (task?.executor === 'model' || (a.task && !task) ? 'dots' : this.waitsForOthers(a) ? 'clock' : null);
    if (kind) ctx.drawImage(this.icon(kind), x - 6, Math.round(a.y) - 40 + bob);
  }

  /** What does the work now: a coding tool, the model, or ordinary code. Scripted work shows nothing. */
  private charm(a: Actor): void {
    const t = a.task && !a.moving ? this.state?.tasks.get(a.task) : undefined;
    const kind = t && charmOf(t);
    if (kind) this.ctx.drawImage(charmImage(kind), Math.round(a.x) + 8, Math.round(a.y) - 11);
  }

  /** The agent that keeps a department shows a clock while its tasks wait for the results of others. */
  private waitsForOthers(a: Actor): boolean {
    if (a.goal !== 'idle' || a.moving || a.home !== this.world.posts[ROLES[a.role].department][0]) return false;
    const q = this.queue.get(ROLES[a.role].department);
    return !!q && q.later > 0 && q.running === 0 && q.waiting === 0;
  }

  private pond(t: number): void {
    const { ctx, world: { pond } } = this;
    ctx.fillStyle = 'rgba(220, 244, 255, 0.55)';
    for (let i = 0; i < 7; i++) { const p = (t * 0.12 + i * 0.37) % 1; const x = pond.x - 34 + ((i * 41) % 68); const y = pond.y - 11 + ((i * 17) % 24); if (p < 0.6) ctx.fillRect(Math.round(x + p * 6), Math.round(y), Math.round(3 + Math.sin(p * 5) * 3), 1); }
    for (let i = 0; i < 2; i++) { const a = t * 0.09 + i * 2.6; this.flipped(images().duck, pond.x + Math.cos(a) * 26 - 6, pond.y + Math.sin(a) * 8 - 9 + Math.round(Math.sin(t * 2 + i)) * 0.5, Math.sin(a) > 0, 13); }
  }

  private butterflies(t: number): void {
    const { ctx } = this;
    for (let i = 0; i < 6; i++) { const x = CAMPUS.x * TILE + 120 + i * 150 + Math.sin(t * 0.5 + i * 2) * 50; const y = (CAMPUS.y + 14 + (i % 3) * 2) * TILE + Math.sin(t * 0.9 + i) * 26; ctx.fillStyle = ['#fff3dc', '#ffc0d0', '#ffe48c'][i % 3]!; const open = Math.floor(t * 7 + i) % 2; ctx.fillRect(Math.round(x) - (open ? 2 : 1), Math.round(y), open ? 2 : 1, 2); ctx.fillRect(Math.round(x) + 1, Math.round(y), open ? 2 : 1, 2); }
  }

  /** Night: a dark blue veil with holes where the lamps and windows are. */
  private darken(t: number, still: boolean): void {
    const { ctx } = this;
    if (!this.lightmap) {
      const { canvas, ctx: c } = sheet(W / 2, H / 2);
      c.fillStyle = '#4b4a86'; c.fillRect(0, 0, W, H);
      c.globalCompositeOperation = 'lighter';
      c.scale(0.5, 0.5);
      const glow = (x: number, y: number, r: number, color: string, power: string) => { const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, `${color}${power}`); g.addColorStop(0.45, `${color}50`); g.addColorStop(1, `${color}00`); c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2); };
      for (const b of this.world.buildings) {
        // Rooms are lit from inside.
        c.fillStyle = '#9c7c4c'; c.fillRect(b.left, b.floorTop - 30, b.right - b.left, b.bottom - b.floorTop + 28);
        for (let x = b.left + 40; x < b.right; x += 75) glow(x, b.floorTop + 30, 74, '#ffcc80', '60');
      }
      for (const l of this.world.lights) glow(l.x, l.y, l.r * 1.9, l.color, 'c0');
      this.lightmap = canvas;
    }
    ctx.globalCompositeOperation = 'multiply';
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.lightmap, 0, 0, W, H);
    ctx.imageSmoothingEnabled = false;
    ctx.globalCompositeOperation = 'lighter';
    for (const l of this.world.lights) if (l.flicker) { ctx.globalAlpha = 0.1 + (still ? 0 : Math.sin(t * 1.7 + l.x) * 0.025); ctx.fillStyle = l.color; ctx.beginPath(); ctx.arc(l.x, l.y, 11, 0, 7); ctx.fill(); }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    if (this.settings.animation === 'full') for (let i = 0; i < 26; i++) { const on = Math.sin(t * 1.3 + i * 1.9); if (on < 0.1) continue; ctx.globalAlpha = Math.min(1, on); ctx.fillStyle = '#e8ff9c'; ctx.fillRect(Math.round(CAMPUS.x * TILE + ((i * 137) % 960) + Math.sin(t * 0.4 + i) * 16), Math.round((CAMPUS.y + 11) * TILE + ((i * 53) % 150) + Math.cos(t * 0.5 + i) * 9), 1, 1); }
    ctx.globalAlpha = 1;
  }

  // ── Text ───────────────────────────────────────────────────────────────

  private plate(text: string, x: number, y: number, strong: boolean): void {
    const { ctx } = this;
    ctx.font = '400 15px Jersey, sans-serif';
    const w = Math.ceil(ctx.measureText(text).width) + 10;
    const X = Math.round(x - w / 2); const Y = Math.round(y + 2);
    ctx.fillStyle = strong ? '#2b2233' : 'rgba(43, 34, 51, 0.72)';
    ctx.fillRect(X + 2, Y, w - 4, 17); ctx.fillRect(X, Y + 2, w, 13);
    ctx.fillStyle = strong ? '#ffd98a' : '#fff6e6';
    ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    ctx.fillText(text, X + w / 2, Y + 9);
  }

  private speech(text: string, x: number, y: number, placed: [number, number, number][]): void {
    const { ctx } = this;
    ctx.font = '400 16px Jersey, sans-serif';
    const w = Math.ceil(ctx.measureText(text).width) + 16;
    let Y = Math.round(y - 24);
    for (const [px, py, pw] of placed) if (Math.abs(px - x) < (pw + w) / 2 + 4 && Math.abs(py - Y) < 26) Y = py - 27;
    Y = Math.max(this.inset.top + 6, Y);
    placed.push([x, Y, w]);
    const X = Math.round(x - w / 2);
    const box = (o: number, c: string) => { ctx.fillStyle = c; ctx.fillRect(X + 3 - o, Y - o, w - 6 + o * 2, 22 + o * 2); ctx.fillRect(X - o, Y + 3 - o, w + o * 2, 16 + o * 2); };
    box(2, '#3a2438');
    ctx.fillRect(Math.round(x) - 5, Y + 22, 10, 6);
    box(0, '#fffaf0');
    ctx.fillRect(Math.round(x) - 3, Y + 21, 6, 5);
    ctx.fillStyle = '#3a2438'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    ctx.fillText(text, X + w / 2, Y + 12);
  }

  private labels(sx: (x: number) => number, sy: (y: number) => number): void {
    const { ctx } = this;
    // From far away every department shows its name and its numbers.
    const far = this.cam.scale < 1.25;
    for (const b of this.world.buildings) {
      const q = this.queue.get(b.id);
      const chosen = this.selected?.id === b.id || this.hover?.id === b.id;
      const busy = q && (q.running || q.waiting || q.approval);
      if (!far && !chosen && !busy) continue;
      const parts: string[] = [];
      if (q?.running) parts.push(`${q.running} working`);
      if (q?.waiting) parts.push(`${q.waiting} waiting`);
      if (q?.approval) parts.push('needs you');
      if (far && !parts.length) parts.push(`${this.teams.get(b.id) ?? 0} agents`);
      const name = DEPARTMENTS[b.id].label;
      const lines = far ? [this.cam.scale < 0.95 ? name.split(' ').at(-1)! : name, parts.join(', ')] : [[name, ...parts].join('   ')];
      ctx.font = `400 ${far ? 15 : 17}px Jersey, sans-serif`;
      const w = Math.max(...lines.map((l) => Math.ceil(ctx.measureText(l).width))) + 24;
      const h = lines.length * 15 + 10;
      const X = Math.round(sx((b.left + b.right) / 2) - w / 2); const Y = Math.round(sy(b.top + (far ? 22 : 26)) - h / 2);
      ctx.fillStyle = '#3a2438'; ctx.fillRect(X + 2, Y - 2, w - 4, h + 4); ctx.fillRect(X - 1, Y + 1, w + 2, h - 2);
      ctx.fillStyle = q?.approval ? '#ffd36b' : chosen ? '#ffe9b8' : '#fff3dc'; ctx.fillRect(X + 2, Y, w - 4, h); ctx.fillRect(X + 1, Y + 1, w - 2, h - 2);
      ctx.fillStyle = b.roof; ctx.fillRect(X + 6, Y + 8, 7, 8);
      ctx.fillStyle = '#3a2438'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      lines.forEach((l, i) => ctx.fillText(l, X + 17, Y + 13 + i * 15));
    }
  }

  // ── Camera and pointer ─────────────────────────────────────────────────

  private measure(): void {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (!r.width || !r.height) return;
    this.view = { w: r.width, h: r.height, dpr };
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    if (this.fitted) this.fit(); else this.clamp();
    // Draw at once: a cleared canvas would flash.
    this.draw();
    this.wake();
  }

  /** Scales are whole device pixels, so that every sprite pixel has the same size. */
  private steps(): number[] { const d = this.view.dpr; return Array.from({ length: 24 }, (_, i) => (i + 1) / d).filter((s) => s >= 0.5 && s <= 6 && s * W >= this.view.w * 0.98 && s * H >= this.view.h * 0.98); }

  /** After the space has changed. Keeps a view that the owner chose. */
  refit(): void { if (this.fitted) this.fit(); }

  fit(): void {
    const { w, h } = this.view;
    const across = w / (CAMPUS.w * TILE); const down = (h - this.inset.top - this.inset.bottom) / ((CAMPUS.h - 2) * TILE);
    // A narrow screen shows a part of the village at a useful size, and the rest is a swipe away.
    const ideal = w < 700 ? Math.max(across, down * 0.95) : Math.min(across, down);
    const steps = this.steps();
    this.cam.scale = steps.filter((s) => s <= ideal * 1.09).at(-1) ?? steps[0]!;
    this.cam.x = (CAMPUS.x + CAMPUS.w / 2) * TILE;
    this.cam.y = (CAMPUS.y + CAMPUS.h / 2 - 0.4) * TILE - (this.inset.top - this.inset.bottom) / 2 / this.cam.scale;
    this.fitted = true;
    this.clamp();
    this.options.onZoom?.(this.cam.scale);
    this.wake();
  }

  zoom(direction: 1 | -1, at?: { x: number; y: number }): void {
    const steps = this.steps();
    const now = steps.reduce((best, s, i) => (Math.abs(s - this.cam.scale) < Math.abs(steps[best]! - this.cam.scale) ? i : best), 0);
    const next = steps[Math.max(0, Math.min(steps.length - 1, now + direction))]!;
    if (next === this.cam.scale) return;
    this.before = null;
    const p = at ?? { x: this.view.w / 2, y: this.view.h / 2 };
    const wx = this.cam.x + (p.x - this.view.w / 2) / this.cam.scale; const wy = this.cam.y + (p.y - this.view.h / 2) / this.cam.scale;
    this.cam.scale = next;
    this.cam.x = wx - (p.x - this.view.w / 2) / next; this.cam.y = wy - (p.y - this.view.h / 2) / next;
    this.fitted = false;
    this.clamp();
    this.options.onZoom?.(next);
    this.wake();
  }

  pan(dx: number, dy: number): void { this.before = null; this.cam.x += dx / this.cam.scale; this.cam.y += dy / this.cam.scale; this.fitted = false; this.clamp(); this.wake(); }

  private clamp(): void {
    const hw = this.view.w / 2 / this.cam.scale; const hh = this.view.h / 2 / this.cam.scale;
    this.cam.x = hw * 2 >= W ? W / 2 : Math.max(hw, Math.min(W - hw, this.cam.x));
    this.cam.y = hh * 2 >= H ? H / 2 : Math.max(hh, Math.min(H - hh, this.cam.y));
  }

  /** Moves the view so that an agent or a building can be seen beside an open panel. */
  focus(p: Pick, panel = 0): void {
    const a = this.actors.get(p.id); const b = this.world.buildings.find((v) => v.id === p.id);
    const t = a ? { x: a.x, y: a.y - 12 } : b ? { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 } : null;
    if (!t) return;
    const s = this.cam.scale;
    const px = (t.x - this.cam.x) * s + this.view.w / 2; const py = (t.y - this.cam.y) * s + this.view.h / 2;
    const room = b ? 200 : 70;
    // Only as far as needed, so that the picture does not jump.
    const over = (v: number, lo: number, hi: number) => (v < lo ? v - lo : v > hi ? v - hi : 0);
    const dx = over(px, room, this.view.w - panel - room); const dy = over(py, this.inset.top + 60, this.view.h - this.inset.bottom - 40);
    if (!dx && !dy) return;
    this.before ??= { x: this.cam.x, y: this.cam.y, fitted: this.fitted };
    this.cam.x += dx / s; this.cam.y += dy / s; this.fitted = false; this.clamp(); this.wake();
  }
  private before: { x: number; y: number; fitted: boolean } | null = null;
  /** Goes back to where the view was before a panel moved it, unless the owner has moved it since. */
  unfocus(): void {
    if (!this.before) return;
    if (this.before.fitted) this.fit(); else { this.cam.x = this.before.x; this.cam.y = this.before.y; this.clamp(); }
    this.before = null;
  }

  pickAt(x: number, y: number): Pick | null {
    const wx = this.cam.x + (x - this.view.w / 2) / this.cam.scale; const wy = this.cam.y + (y - this.view.h / 2) / this.cam.scale;
    let best: Actor | null = null;
    for (const a of this.order) if (Math.abs(a.x - wx) < 8 && wy < a.y + 3 && wy > a.y - 25 && (!best || a.y > best.y)) best = a;
    if (best) return { kind: 'agent', id: best.id };
    const b = this.world.buildings.find((v) => wx > v.left - 6 && wx < v.right + 6 && wy > v.top - 12 && wy < v.bottom + 6);
    if (b) return { kind: 'department', id: b.id };
    const post = this.world.doors.courtyard;
    return Math.abs(wx - post.x) < 40 && wy > post.y - 70 && wy < post.y - 6 ? { kind: 'department', id: 'courtyard' } : null;
  }

  private listen(): void {
    const c = this.canvas;
    const on = <K extends keyof HTMLElementEventMap>(type: K, f: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => { c.addEventListener(type, f, o); this.cleanup.push(() => c.removeEventListener(type, f)); };
    const local = (e: PointerEvent | WheelEvent) => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    on('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, local(e));
      if (this.pointers.size === 2) { const [a, b] = [...this.pointers.values()]; this.pinch = Math.hypot(a!.x - b!.x, a!.y - b!.y); this.drag = null; return; }
      const p = local(e);
      this.drag = { x: p.x, y: p.y, cx: this.cam.x, cy: this.cam.y, moved: false, id: e.pointerId };
    });
    on('pointermove', (e) => {
      const p = local(e);
      if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, p);
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()]; const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        if (Math.abs(d - this.pinch) > 45) { this.zoom(d > this.pinch ? 1 : -1, { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 }); this.pinch = d; }
        return;
      }
      if (this.drag) {
        const dx = p.x - this.drag.x; const dy = p.y - this.drag.y;
        if (!this.drag.moved && Math.hypot(dx, dy) < 5) return;
        this.before = null; this.drag.moved = true; c.style.cursor = 'grabbing'; this.fitted = false;
        this.cam.x = this.drag.cx - dx / this.cam.scale; this.cam.y = this.drag.cy - dy / this.cam.scale;
        this.clamp(); this.wake();
        return;
      }
      const h = this.pickAt(p.x, p.y);
      if (h?.id !== this.hover?.id) { this.hover = h; this.options.onHover?.(h); this.wake(); }
      c.style.cursor = h ? 'pointer' : 'grab';
    });
    const up = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      const d = this.drag;
      this.drag = null;
      c.style.cursor = 'grab';
      if (d && !d.moved && e.type === 'pointerup') { const p = local(e); this.options.onPick(this.pickAt(p.x, p.y)); }
    };
    on('pointerup', up); on('pointercancel', up);
    on('pointerleave', () => { if (this.hover) { this.hover = null; this.wake(); } });
    let wheel = 0;
    on('wheel', (e) => {
      if (this.options.inPage && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) { this.pan(e.deltaX, 0); return; }
      wheel += e.ctrlKey ? e.deltaY * 6 : e.deltaY;
      if (Math.abs(wheel) > 60) { this.zoom(wheel < 0 ? 1 : -1, local(e)); wheel = 0; }
    }, { passive: false });
    on('keydown', (e) => {
      const move: Record<string, [number, number]> = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60] };
      if (move[e.key]) { this.pan(...move[e.key]!); e.preventDefault(); }
      else if (e.key === '+' || e.key === '=') this.zoom(1);
      else if (e.key === '-') this.zoom(-1);
      else if (e.key === '0') this.fit();
      else if (e.key === 'Escape') this.options.onPick(null);
    });
  }

  /** For tests and the performance report. */
  inspect(): { agents: number; moving: number; working: number; at: (id: string) => { x: number; y: number; department: string | null } | null; screen: (id: string) => { x: number; y: number } | null } {
    const project = (x: number, y: number) => ({ x: (x - this.cam.x) * this.cam.scale + this.view.w / 2, y: (y - this.cam.y) * this.cam.scale + this.view.h / 2 });
    return {
      agents: this.order.length, moving: this.order.filter((a) => a.moving).length, working: this.order.filter((a) => a.task).length,
      at: (id) => { const a = this.actors.get(id); return a ? { x: a.x, y: a.y, department: a.station?.key.split(':')[0] ?? null } : null; },
      screen: (id) => { const a = this.actors.get(id); if (a) return project(a.x, a.y - 12); const b = this.world.buildings.find((v) => v.id === id); return b ? project((b.left + b.right) / 2, b.top + 16) : null; },
    };
  }
}

const STARTED: Partial<Record<RoleId, string>> = {
  researcher: 'Checking the evidence...', analyst: 'Working through it...', developer: 'Building it...', verifier: 'Let me check that.', critic: 'Looking for gaps...', synthesizer: 'Putting it together...', archivist: 'Off to the archive!', coordinator: 'Sharing out the work.', planner: 'Drawing up a plan.',
};

// ── Shared images ────────────────────────────────────────────────────────

const BAKES = 24;
const PAGE_W = 1936; // four agents beside each other
const PAGE_H = 1960;
const PER_PAGE = 4 * Math.floor(PAGE_H / CELL_H);
const cellOf = (tile: number) => { const i = tile % PER_PAGE; return { x: (i % 4) * CELL_W * FRAMES.length, y: Math.floor(i / 4) * CELL_H }; };

function sheet(w: number, h: number) { const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h; return { canvas, ctx: canvas.getContext('2d')! }; }
const imageData = (p: Px): ImageData => new ImageData(new Uint8ClampedArray(p.data.buffer as ArrayBuffer), p.w, p.h);
export function toCanvas(p: Px): HTMLCanvasElement { const { canvas, ctx } = sheet(p.w, p.h); ctx.putImageData(imageData(p), 0, 0); return canvas; }

let worldCache: World | null = null;
const shared = (): World => (worldCache ??= buildWorld());
let imageCache: { ground: HTMLCanvasElement; props: HTMLCanvasElement; at: { x: number; y: number }[]; cat: HTMLCanvasElement[]; duck: HTMLCanvasElement } | null = null;
/** All props on one sheet, because switching between many small images is slow. */
function images() {
  if (imageCache) return imageCache;
  const w = shared();
  const seen = new Map<string, { x: number; y: number }>();
  const width = 2048;
  let x = 0; let y = 0; let row = 0;
  const places: { p: Px; x: number; y: number }[] = [];
  const at = w.props.map(({ sprite: p }) => {
    const key = `${p.w}:${p.h}:${fingerprint(p)}`;
    const old = seen.get(key);
    if (old) return old;
    if (x + p.w > width) { x = 0; y += row + 1; row = 0; }
    const place = { x, y };
    places.push({ p, x, y });
    seen.set(key, place);
    x += p.w + 1; row = Math.max(row, p.h);
    return place;
  });
  const { canvas, ctx } = sheet(width, y + row);
  for (const { p, x: px, y: py } of places) ctx.putImageData(imageData(p), px, py);
  return (imageCache = { ground: toCanvas(w.ground), props: canvas, at, cat: [toCanvas(cat(0)), toCanvas(cat(1)), toCanvas(cat(2))], duck: toCanvas(duck()) });
}
function fingerprint(p: Px): number { let h = 7; for (const v of p.data) h = (Math.imul(h, 31) + v) | 0; return h; }

// ── Path finding on a grid of 8-pixel cells ──────────────────────────────

const N = GRID.w * GRID.h;
const cost = new Float32Array(N);
const from = new Int32Array(N);
const stamp = new Uint32Array(N);
let round = 0;

function nearestFree(blocked: Uint8Array, x: number, y: number): number {
  const cx = Math.max(0, Math.min(GRID.w - 1, Math.floor(x / CELL))); const cy = Math.max(0, Math.min(GRID.h - 1, Math.floor(y / CELL)));
  for (let r = 0; r < 14; r++) {
    let best = -1; let bd = Infinity;
    for (let j = cy - r; j <= cy + r; j++) for (let i = cx - r; i <= cx + r; i++) {
      if (Math.max(Math.abs(i - cx), Math.abs(j - cy)) !== r || i < 0 || j < 0 || i >= GRID.w || j >= GRID.h || blocked[j * GRID.w + i]) continue;
      const d = Math.hypot(i * CELL + 4 - x, j * CELL + 4 - y);
      if (d < bd) { bd = d; best = j * GRID.w + i; }
    }
    if (best >= 0) return best;
  }
  return cy * GRID.w + cx;
}

export function findPath(blocked: Uint8Array, x0: number, y0: number, x1: number, y1: number): number[] {
  const start = nearestFree(blocked, x0, y0); const goal = nearestFree(blocked, x1, y1);
  if (start === goal) return [x1, y1];
  round++;
  const gx = goal % GRID.w; const gy = Math.floor(goal / GRID.w);
  const guess = (i: number) => { const dx = Math.abs((i % GRID.w) - gx); const dy = Math.abs(Math.floor(i / GRID.w) - gy); return Math.max(dx, dy) + 0.414 * Math.min(dx, dy); };
  const heap: [number, number][] = [[guess(start), start]];
  cost[start] = 0; from[start] = -1; stamp[start] = round;
  let found = false;
  while (heap.length) {
    const [f, i] = heap[0]!;
    const tail = heap.pop()!;
    if (heap.length) { heap[0] = tail; let k = 0; for (;;) { let c = k * 2 + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1]![0] < heap[c]![0]) c++; if (heap[k]![0] <= heap[c]![0]) break; [heap[k], heap[c]] = [heap[c]!, heap[k]!]; k = c; } }
    if (i === goal) { found = true; break; }
    if (f > cost[i]! + guess(i) + 0.001) continue;
    const x = i % GRID.w; const y = Math.floor(i / GRID.w);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx; const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= GRID.w || ny >= GRID.h) continue;
      const n = ny * GRID.w + nx;
      if (blocked[n] || (dx && dy && (blocked[y * GRID.w + nx] || blocked[ny * GRID.w + x]))) continue;
      const c = cost[i]! + (dx && dy ? 1.414 : 1);
      if (stamp[n] === round && cost[n]! <= c) continue;
      stamp[n] = round; cost[n] = c; from[n] = i;
      heap.push([c + guess(n), n]);
      let k = heap.length - 1;
      while (k > 0) { const p = (k - 1) >> 1; if (heap[p]![0] <= heap[k]![0]) break; [heap[p], heap[k]] = [heap[k]!, heap[p]!]; k = p; }
    }
  }
  if (!found) return [x1, y1];
  const cells: number[] = [];
  for (let i = goal; i !== -1; i = from[i]!) cells.push(i);
  cells.reverse();
  // Keeps only the corners.
  const out: number[] = [];
  for (let i = 1; i < cells.length - 1; i++) if (cells[i + 1]! - cells[i]! !== cells[i]! - cells[i - 1]!) out.push((cells[i]! % GRID.w) * CELL + 4, Math.floor(cells[i]! / GRID.w) * CELL + 4);
  out.push(x1, y1);
  return out;
}

const charms = new Map<Charm, HTMLCanvasElement>();
function charmImage(kind: Charm): HTMLCanvasElement { let im = charms.get(kind); if (!im) charms.set(kind, (im = toCanvas(CHARMS[kind]))); return im; }
export const charmUrl = (kind: Charm): string => charmImage(kind).toDataURL();

const portraits = new Map<string, string>();
/** Head and shoulders of an agent, as an image address. */
export function portrait(seed: number, role: RoleId, customRole: string | null): string {
  const key = `${seed}:${role}:${customRole}`;
  let url = portraits.get(key);
  if (!url) {
    const accent = customRole ? ACCENTS[hash32(customRole) % ACCENTS.length]! : null;
    const p = drawPerson(lookOf(seed, role, accent), 'down');
    const { canvas, ctx } = sheet(22, 22);
    ctx.fillStyle = shade(OUTFITS[role].top, -0.0 + 0.1); ctx.fillRect(0, 0, 22, 22);
    ctx.fillStyle = 'rgba(255, 246, 230, 0.5)'; ctx.fillRect(0, 0, 22, 22);
    ctx.drawImage(toCanvas(p), 0, 0);
    url = canvas.toDataURL();
    portraits.set(key, url);
  }
  return url;
}
export type { TaskView };
