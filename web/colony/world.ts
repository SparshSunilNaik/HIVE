import type { DepartmentId } from '../../src/shared/contracts.ts';
import { rng } from '../../src/shared/random.ts';
import * as prop from './props.ts';
import { Px, light, mix, shade, type Color } from './px.ts';
import type { Frame } from './people.ts';

export const TILE = 16;
/** The whole painted world in tiles, and where the campus lies in it. */
export const WORLD = { w: 104, h: 68 };
export const CAMPUS = { x: 22, y: 18, w: 60, h: 32 };
const CELL = 8;
export const GRID = { w: WORLD.w * 2, h: WORLD.h * 2 };

export interface Building { id: Exclude<DepartmentId, 'courtyard'>; x: number; y: number; w: number; roof: Color; wall: Color; floor: Color; north: boolean }
/** Where a working agent stands, and what it looks like there. */
export interface Station { x: number; y: number; poses: [Frame, Frame]; flip: boolean }
export interface Placed { sprite: Px; x: number; y: number; base: number }
export interface Light { x: number; y: number; r: number; color: Color; flicker?: boolean }
export interface Spot { x: number; y: number; sit: boolean }

const FLOOR = 6;
const BUILDINGS: Building[] = [
  { id: 'library', x: 2, y: 1, w: 15, roof: '#4f7fc4', wall: '#f2dcb8', floor: '#c08a5c', north: false },
  { id: 'hall', x: 21, y: 1, w: 18, roof: '#c4505c', wall: '#f8e4c0', floor: '#cc9868', north: false },
  { id: 'laboratory', x: 43, y: 1, w: 15, roof: '#3fa8a4', wall: '#e4ecea', floor: '#cfd8dc', north: false },
  { id: 'workshop', x: 1, y: 20, w: 15, roof: '#e88c3c', wall: '#f0d4a8', floor: '#b89478', north: true },
  { id: 'studio', x: 18, y: 20, w: 11, roof: '#e8829c', wall: '#fbe6dc', floor: '#d8a47c', north: true },
  { id: 'archive', x: 31, y: 20, w: 11, roof: '#9270c4', wall: '#e8dcec', floor: '#a8829c', north: true },
  { id: 'bureau', x: 44, y: 20, w: 15, roof: '#5eaa62', wall: '#eee4c4', floor: '#b8966c', north: true },
];

export interface World {
  ground: Px; props: Placed[]; stations: Record<DepartmentId, Station[]>; posts: Record<DepartmentId, Spot[]>; doors: Record<DepartmentId, { x: number; y: number }>;
  buildings: (Building & { left: number; top: number; right: number; bottom: number; floorTop: number })[];
  spots: Spot[]; lights: Light[]; blocked: Uint8Array; pond: { x: number; y: number; rx: number; ry: number }; perch: { x: number; y: number };
}

export function buildWorld(): World {
  const ox = CAMPUS.x * TILE;
  const oy = CAMPUS.y * TILE;
  const ground = new Px(WORLD.w * TILE, WORLD.h * TILE);
  const props: Placed[] = [];
  const lights: Light[] = [];
  const blocked = new Uint8Array(GRID.w * GRID.h);
  const stations = Object.fromEntries(['hall', 'library', 'workshop', 'laboratory', 'bureau', 'archive', 'studio', 'courtyard'].map((d) => [d, []])) as unknown as World['stations'];
  const posts = Object.fromEntries(Object.keys(stations).map((d) => [d, []])) as unknown as World['posts'];
  const doors = {} as World['doors'];
  const random = rng(4483);

  const block = (x: number, y: number, w: number, h: number, v = 1) => {
    for (let j = Math.floor(y / CELL); j < Math.ceil((y + h) / CELL); j++) for (let i = Math.floor(x / CELL); i < Math.ceil((x + w) / CELL); i++) if (i >= 0 && j >= 0 && i < GRID.w && j < GRID.h) blocked[j * GRID.w + i] = v;
  };
  /** Places a prop by the middle of its foot. `foot` is the depth of the ground it covers. */
  const put = (sprite: Px, cx: number, base: number, foot = 0, inset = 2, sortBase = base) => {
    props.push({ sprite, x: Math.round(cx - sprite.w / 2), y: Math.round(base - sprite.h), base: sortBase });
    if (foot) block(cx - sprite.w / 2 + inset, base - foot, sprite.w - inset * 2, foot);
  };

  // ── Grass, meadow and paths ────────────────────────────────────────────
  const G = ['#93c86c', '#8cc267', '#9bce73', '#86bb62'] as const;
  ground.rect(0, 0, ground.w, ground.h, G[0]);
  for (let i = 0; i < 520; i++) ground.ellipse(random() * ground.w, random() * ground.h, 10 + random() * 34, 6 + random() * 16, random() < 0.5 ? G[1] : G[2]);
  for (let i = 0; i < 5200; i++) {
    const x = Math.floor(random() * ground.w); const y = Math.floor(random() * ground.h);
    const c = random() < 0.6 ? G[3] : '#a8d880';
    ground.dots(c, [x, y], [x + 2, y], [x + 1, y + 1]);
  }
  for (let i = 0; i < 420; i++) { const x = random() * ground.w; const y = random() * ground.h; const c = ['#fff6e0', '#ffd8e0', '#ffe48c', '#d8c8f8'][Math.floor(random() * 4)]!; ground.dots(c, [x | 0, y | 0], [(x | 0) + 1, y | 0], [x | 0, (y | 0) + 1], [(x | 0) + 1, (y | 0) + 1]); }

  const SAND = '#ecd09c';
  const paths: [number, number, number, number][] = [[1, 13, 58, 2.5], [1, 18, 58, 1.5], [1, 13.5, 1.5, 6], [57.5, 13.5, 1.5, 6]];
  for (const x of [8.5, 29, 49.5]) paths.push([x, 11, 2, 3]);
  for (const b of BUILDINGS.filter((v) => v.north)) paths.push([b.x + b.w / 2 - 1, 18.5, 2, 1.75]);
  // All edges first and all surfaces after, so that joining paths have no seams.
  const px = paths.map(([x, y, w, h]) => [ox + x * TILE, oy + y * TILE, w * TILE, h * TILE] as const);
  for (const [X, Y, W, H] of px) ground.round(X - 2, Y - 2, W + 4, H + 4, '#c8a470');
  for (const [X, Y, W, H] of px) {
    ground.rect(X, Y, W, H, SAND);
    for (let i = 0; i < (W * H) / 70; i++) { const x = X + 1 + Math.floor(random() * (W - 5)); const y = Y + 1 + Math.floor(random() * (H - 3)); if (random() < 0.5) ground.rect(x, y, 2, 1, '#dcbc84'); else ground.rect(x, y, 3, 2, '#f6e0b4').rect(x, y + 2, 3, 1, '#d8b880'); }
  }
  // The round plaza in the middle.
  const plaza = { x: ox + 30 * TILE, y: Math.round(oy + 16.5 * TILE) };
  ground.ellipse(plaza.x, plaza.y, 86, 44, '#b89a80').ellipse(plaza.x, plaza.y, 84, 42, '#e8d2b0');
  for (let ring = 0; ring < 5; ring++) {
    const n = 14 + ring * 9;
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + ring * 0.3; const x = Math.round(plaza.x + Math.cos(a) * (18 + ring * 15)); const y = Math.round(plaza.y + Math.sin(a) * (9 + ring * 7.6)); const c = ['#f4e2c4', '#dcc29c', '#e4ccac'][(i + ring) % 3]!; ground.round(x - 4, y - 2, 9, 5, c).rect(x - 3, y + 2, 7, 1, '#c8aa88'); }
  }

  // ── Pond ───────────────────────────────────────────────────────────────
  const pond = { x: ox + 14.2 * TILE, y: oy + 16.3 * TILE, rx: 50, ry: 22 };
  ground.ellipse(pond.x, pond.y, pond.rx + 5, pond.ry + 4, '#c8a470').ellipse(pond.x, pond.y, pond.rx + 3, pond.ry + 2, '#ecd09c').ellipse(pond.x, pond.y, pond.rx, pond.ry, '#4c94c0').ellipse(pond.x, pond.y + 2, pond.rx - 2, pond.ry - 3, '#64b0d8').ellipse(pond.x - 6, pond.y + 3, pond.rx - 14, pond.ry - 9, '#7cc4e4');
  for (const [dx, dy] of [[-30, 4], [-22, 9], [24, 8], [32, 2]] as const) { ground.ellipse(pond.x + dx, pond.y + dy, 5, 2.6, '#5aa860').rect(pond.x + dx, pond.y + dy, 5, 1, '#64b0d8'); if (dx % 4) ground.rect(pond.x + dx - 2, pond.y + dy - 2, 3, 2, '#ffb0c4'); }
  for (let i = 0; i < 14; i++) ground.rect(pond.x - 36 + Math.floor(random() * 70), pond.y - 12 + Math.floor(random() * 24), 4 + Math.floor(random() * 4), 1, '#a8dcf0');
  for (let y = -pond.ry - 2; y <= pond.ry + 2; y += 4) { const w = pond.rx * Math.sqrt(Math.max(0, 1 - (y / (pond.ry + 3)) ** 2)); block(pond.x - w, pond.y + y, w * 2, 4); }

  // ── Buildings ──────────────────────────────────────────────────────────
  const buildings = BUILDINGS.map((b) => {
    const left = ox + b.x * TILE; const top = oy + b.y * TILE; const width = b.w * TILE;
    const floorTop = top + 4 * TILE; const bottom = floorTop + FLOOR * TILE; const right = left + width;
    paintFloor(ground, b, left, floorTop, width, FLOOR * TILE);
    // The back of a house is one prop, so that agents behind it disappear behind the roof.
    const back = paintBack(b, width);
    props.push({ sprite: back, x: left - 6, y: top - 14, base: floorTop + 2 });
    block(left - 6, top, width + 12, 4 * TILE + 4);
    block(left - 4, floorTop, 8, FLOOR * TILE); block(right - 4, floorTop, 8, FLOOR * TILE);
    // Side walls and the low front wall.
    const side = new Px(6, FLOOR * TILE + 8).rect(0, 0, 6, FLOOR * TILE + 8, shade(b.wall, 0.2)).rect(1, 0, 3, FLOOR * TILE + 7, b.wall).rect(0, FLOOR * TILE + 7, 6, 1, '#3a2438');
    ground.blit(side, left - 3, floorTop); ground.blit(side, right - 3, floorTop);
    const cx = left + width / 2;
    const lip = (x: number, w: number) => props.push({ sprite: new Px(w, 11).rect(0, 0, w, 11, '#3a2438').rect(0, 1, w, 9, shade(b.wall, 0.12)).rect(0, 1, w, 3, light(b.wall, 0.4)).rect(0, 8, w, 2, shade(b.wall, 0.35)), x, y: bottom - 5, base: bottom + 6 });
    if (b.north) {
      lip(left - 3, width + 6); block(left, bottom - 4, width, 8);
      const doorX = Math.floor(cx / 16) * 16 + (b.w % 2 ? 0 : 0);
      block(doorX, top - 8, 16, 4 * TILE + 16, 0);
      doors[b.id] = { x: doorX + 8, y: top - 10 };
      for (const dx of [-width * 0.32, width * 0.32]) { ground.rect(cx + dx - 16, bottom + 7, 32, 6, '#a8683c'); props.push({ sprite: prop.flowers(b.x + Math.round(dx)), x: Math.round(cx + dx - 15), y: bottom - 1, base: bottom + 14 }, { sprite: prop.flowers(b.x + Math.round(dx) + 3), x: Math.round(cx + dx), y: bottom - 1, base: bottom + 14 }); }
    } else {
      lip(left - 3, width / 2 - 13); lip(cx + 16, width / 2 - 13);
      block(left, bottom - 4, width / 2 - 16, 8); block(cx + 16, bottom - 4, width / 2 - 16, 8);
      ground.rect(cx - 16, bottom - 6, 32, 14, SAND).rect(cx - 14, bottom - 3, 28, 7, mix(b.roof, '#ffffff', 0.2)).rect(cx - 12, bottom - 2, 24, 5, b.roof);
      doors[b.id] = { x: cx, y: bottom + 12 };
    }
    return { ...b, left, top, right, bottom, floorTop };
  });
  const at = (id: Building['id']) => buildings.find((b) => b.id === id)!;
  const rug = (x: number, y: number, w: number, h: number, c: Color) => { ground.round(x, y, w, h, shade(c)).round(x + 1, y + 1, w - 2, h - 2, c).round(x + 4, y + 3, w - 8, h - 6, light(c, 0.35)).round(x + 5, y + 4, w - 10, h - 8, c); for (let i = 0; i < h; i += 2) ground.set(x - 1, y + i, light(c, 0.5)).set(x + w, y + i, light(c, 0.5)); };
  const TYPE: [Frame, Frame] = ['type1', 'type2'];
  const READ: [Frame, Frame] = ['read1', 'read2'];
  const LOOK: [Frame, Frame] = ['look1', 'look2'];
  const station = (d: DepartmentId, x: number, y: number, poses: [Frame, Frame], flip = false) => stations[d].push({ x: Math.round(x), y: Math.round(y), poses, flip });

  { // Library: shelves along the wall, reading tables with a reader behind each.
    const b = at('library');
    for (let i = 0; i < 7; i++) if (i !== 3) put(prop.bookshelf(i), b.left + 24 + i * 32, b.floorTop + 8, 8, 0);
    put(prop.globe(), b.left + 120, b.floorTop + 10, 6);
    rug(b.left + 74, b.floorTop + 30, 92, 54, '#5c84c8');
    for (let row = 0; row < 2; row++) for (let i = 0; i < 5; i++) { const x = b.left + 32 + i * 44; const y = b.floorTop + 46 + row * 36; if (row === 1 && i === 2) continue; put(prop.readingTable(row * 5 + i), x, y, 10); station('library', x, y - 14, READ); lights.push({ x: x + 11, y: y - 18, r: 20, color: '#ffe0a0' }); }
    put(prop.plant(1), b.right - 14, b.bottom - 8, 6); put(prop.armchair('#c86450'), b.left + 20, b.bottom - 4, 8);
  }
  { // Town Hall: the plan table in the middle, desks on both sides.
    const b = at('hall');
    const cx = (b.left + b.right) / 2;
    rug(cx - 44, b.floorTop + 34, 88, 46, '#c8606c');
    put(prop.roundTable(), cx, b.floorTop + 68, 18, 4);
    for (const [dx, flip] of [[-34, false], [34, true]] as const) station('hall', cx + dx, b.floorTop + 58, LOOK, flip);
    station('hall', cx - 12, b.floorTop + 42, READ); station('hall', cx + 12, b.floorTop + 42, READ);
    for (const side of [-1, 1]) for (let row = 0; row < 2; row++) { const x = cx + side * 104; const y = b.floorTop + 44 + row * 38; put(prop.chiefDesk(), x, y, 10); station('hall', x, y - 14, READ); lights.push({ x, y: y - 14, r: 22, color: '#ffe0a0' }); }
    for (const side of [-1, 1]) { put(prop.plant(side + 2), cx + side * 66, b.floorTop + 12, 6); put(prop.bookshelf(side + 20, 26), cx + side * 126, b.floorTop + 8, 8, 0); }
    put(prop.coffee(), cx + 66, b.floorTop + 82, 8);
  }
  { // Laboratory: benches, screens and a server that hums.
    const b = at('laboratory');
    put(prop.server(), b.left + 18, b.floorTop + 14, 10, 1); put(prop.server(), b.left + 38, b.floorTop + 14, 10, 1);
    for (let row = 0; row < 2; row++) for (let i = 0; i < 6; i++) { if (row === 0 && i < 1) continue; const x = b.left + 26 + i * 38; const y = b.floorTop + 26 + row * 38; put(prop.labBench(i + row), x, y, 10); station('laboratory', x, y + 10, TYPE); if ((i + row) % 2) lights.push({ x, y: y - 20, r: 18, color: '#a8ecd8' }); }
    put(prop.plant(0), b.right - 12, b.bottom - 8, 6); put(prop.crate(), b.left + 16, b.bottom - 8, 8);
  }
  { // Workshop: computers in two rows.
    const b = at('workshop');
    for (let row = 0; row < 2; row++) for (let i = 0; i < 6; i++) { const x = b.left + 26 + i * 38; const y = b.floorTop + 26 + row * 38; if (row === 0 && Math.abs(x - doors.workshop.x) < 24) continue; put(prop.computerDesk(i + row * 5), x, y, 10); station('workshop', x, y + 10, TYPE); lights.push({ x, y: y - 20, r: 20, color: '#a8d8f8' }); }
    put(prop.crate(), b.right - 14, b.bottom - 8, 8); put(prop.barrel(), b.left + 13, b.bottom - 7, 6);
  }
  { // Studio: easels in the light of the window.
    const b = at('studio');
    rug(b.left + 40, b.floorTop + 40, 96, 34, '#e898ac');
    for (let i = 0; i < 4; i++) { const x = b.left + 22 + i * 44; if (Math.abs(x - doors.studio.x) < 20) continue; put(prop.easel(i), x, b.floorTop + 32, 8, 3); station('studio', x, b.floorTop + 44, TYPE); }
    for (let i = 0; i < 4; i++) { const x = b.left + 26 + i * 41; put(prop.easel(i + 4), x, b.floorTop + 74, 8, 3); station('studio', x, b.floorTop + 86, TYPE); }
    lights.push({ x: b.left + 40, y: b.floorTop + 30, r: 40, color: '#ffe0b0' }, { x: b.right - 40, y: b.floorTop + 30, r: 40, color: '#ffe0b0' });
  }
  { // Archive: shelves and drawers.
    const b = at('archive');
    for (let i = 0; i < 5; i++) { const x = b.left + 20 + i * 34; if (Math.abs(x - doors.archive.x) < 24) continue; put(prop.archiveShelf(i), x, b.floorTop + 10, 8, 0); }
    for (let i = 0; i < 5; i++) { const x = b.left + 22 + i * 33; if (Math.abs(x - doors.archive.x) < 14) continue; put(prop.cabinet(i), x, b.floorTop + 58, 8, 2); station('archive', x, b.floorTop + 69, TYPE); }
    put(prop.crate(), b.left + 15, b.bottom - 8, 8); put(prop.crate(), b.left + 31, b.bottom - 8, 8); put(prop.plant(3), b.right - 12, b.bottom - 8, 6);
    lights.push({ x: (b.left + b.right) / 2, y: b.floorTop + 36, r: 46, color: '#e8d0ff' });
  }
  { // Bureau: desks with lamps, inspected from the side.
    const b = at('bureau');
    for (let row = 0; row < 2; row++) for (let i = 0; i < 5; i++) { const x = b.left + 34 + i * 45; const y = b.floorTop + 30 + row * 40; if (row === 0 && Math.abs(x - doors.bureau.x) < 26) continue; put(prop.inspectionDesk(i + row), x, y, 10); station('bureau', x - 13, y + 11, LOOK); lights.push({ x: x - 6, y: y - 14, r: 20, color: '#ffe8a8' }); }
    put(prop.plant(4), b.right - 12, b.bottom - 8, 6);
  }

  // ── Courtyard ──────────────────────────────────────────────────────────
  const C = (x: number, y: number): [number, number] => [ox + x * TILE, oy + y * TILE];
  const perch = { x: plaza.x + 30, y: plaza.y + 26 };
  put(prop.lanternTree(), plaza.x, plaza.y + 20, 8, 34);
  for (const [lx, ly, c] of prop.LANTERNS) lights.push({ x: plaza.x - 48 + lx + 3, y: plaza.y - 80 + ly + 4, r: 26, color: c, flicker: true });
  const spots: Spot[] = [];
  const sit = (x: number, y: number) => { put(prop.bench(), x, y, 6); for (const dx of [-9, 9]) spots.push({ x: Math.round(x + dx), y: Math.round(y + 1), sit: true }); };
  for (const [x, y] of [[23.2, 14.2], [36.8, 14.2], [7, 17.6], [41.2, 17.7], [20.6, 18.1], [54.5, 17.8]] as const) sit(...C(x, y));
  { const [x, y] = C(50.6, 17.7); put(prop.postOffice(), x, y, 22); put(prop.mailbox(), x - 44, y, 6); lights.push({ x: x - 10, y: y - 20, r: 40, color: '#ffe0a0' }); stations.courtyard.push({ x: x - 9, y: y + 10, poses: ['up', 'up'], flip: false }); for (let i = 0; i < 4; i++) posts.courtyard.push({ x: x - 28 + i * 15, y: y + 12 + (i % 2) * 5, sit: false }); doors.courtyard = { x: x - 8, y: y + 10 }; }
  put(prop.cart(), ...C(42.5, 14.6), 14); lights.push({ x: C(42.5, 0)[0], y: C(0, 13)[1], r: 30, color: '#ffd090' });
  put(prop.noticeboard(), ...C(26.2, 12.6), 6); put(prop.signpost(), ...C(33.6, 12.5), 5);
  put(prop.picnic(), ...C(6.5, 16.3), 0, 0, C(0, 15)[1]);
  for (const [x, y] of [[3.2, 12.7], [18.3, 12.7], [40.6, 12.7], [56.6, 12.7], [16.9, 19.7], [42.9, 19.7]] as const) { const [X, Y] = C(x, y); put(prop.lampPost(), X, Y, 4, 4); lights.push({ x: X, y: Y - 32, r: 46, color: '#ffd890' }); }
  for (const [x, y, n] of [[19.2, 9.6, 1], [40.9, 9.8, 4], [0.7, 9, 2], [59.2, 9.4, 0], [19, 6, 9], [41, 5.6, 7]] as const) put(prop.tree(n), ...C(x, y), 5, 14);
  for (const [x, y, n] of [[19.8, 16.9, 1], [9.9, 14, 3], [38.8, 17.6, 0], [46, 14.2, 1], [57, 15.6, 3], [2.9, 17.4, 0], [17, 24, 2], [29.9, 25, 1], [43, 24.4, 3], [17, 28, 1], [30, 28.6, 0], [43, 28.4, 0]] as const) put(prop.bush(n), ...C(x, y), 6, 4);
  for (const [x, y, n] of [[22, 12.5, 1], [38, 12.5, 2], [5.4, 12.5, 3], [14, 12.5, 4], [46.5, 12.5, 5], [53, 12.5, 6], [24.9, 19.2, 7], [35.2, 19.2, 8], [11, 19.1, 9], [48, 19.6, 10], [40, 15.7, 11], [20.4, 15.2, 12]] as const) put(prop.flowers(n), ...C(x, y));

  // ── Forest around the campus ───────────────────────────────────────────
  const clear = { x0: ox - 26, y0: oy - 24, x1: ox + CAMPUS.w * TILE + 26, y1: oy + CAMPUS.h * TILE + 30 };
  let n = 0;
  for (let y = 20; y < WORLD.h * TILE + 30; y += 21) for (let x = -10; x < WORLD.w * TILE + 20; x += 30) {
    const X = x + ((y / 21) % 2) * 15 + (random() - 0.5) * 14; const Y = y + (random() - 0.5) * 10;
    if (X > clear.x0 - 8 && X < clear.x1 + 8 && Y > clear.y0 && Y < clear.y1) continue;
    const d = Math.max(clear.x0 - X, X - clear.x1, (clear.y0 - Y) * 1.2, (Y - clear.y1) * 1.2);
    // A clearing all around, then trees that grow denser with distance.
    if (d < 60 ? random() < 0.86 : random() < 0.28) { if (random() < 0.12) put(random() < 0.5 ? prop.bush(n) : prop.flowers(n), X, Y); n++; continue; }
    put(prop.tree(n++), X, Y, 5, 14);
  }

  // Each department keeps one place for an agent that waits at home.
  for (const b of buildings) posts[b.id].push({ x: b.north ? b.left + 60 : b.left + b.w * 8 - 36, y: b.bottom - 10, sit: false }, { x: b.right - 44, y: b.bottom - 10, sit: false });

  // Standing room, nearest to the tree first.
  const free = (x: number, y: number) => !blocked[Math.floor(y / CELL) * GRID.w + Math.floor(x / CELL)];
  const stand: Spot[] = [];
  for (let y = 24; y < WORLD.h * TILE - 8; y += 15) for (let x = 24; x < WORLD.w * TILE - 24; x += 19) {
    const X = Math.round(x + (random() - 0.5) * 9); const Y = Math.round(y + (random() - 0.5) * 8);
    if (!free(X, Y) || !free(X - 7, Y) || !free(X + 7, Y)) continue;
    if (buildings.some((b) => X > b.left - 10 && X < b.right + 10 && Y > b.top - 14 && Y < b.bottom + 14)) continue;
    // Keep the doors clear.
    if (Object.values(doors).some((d) => Math.abs(d.x - X) < 18 && Math.abs(d.y - Y) < 22)) continue;
    stand.push({ x: X, y: Y, sit: false });
  }
  const far = (s: Spot) => Math.hypot(s.x - plaza.x, (s.y - plaza.y) * (Math.abs(s.y - plaza.y) > 70 ? 6 : 1.6));
  // The nearest places fill in random order, so that small colonies do not huddle.
  const near = stand.filter((s) => far(s) < 470).map((s) => ({ s, k: random() })).sort((a, b) => a.k - b.k).map((v) => v.s);
  spots.push(...near, ...stand.filter((s) => far(s) >= 470).sort((a, b) => far(a) - far(b)));

  props.sort((a, b) => a.base - b.base);
  return { ground, props, stations, posts, doors, buildings, spots, lights, blocked, pond, perch };
}

function paintFloor(g: Px, b: Building, x: number, y: number, w: number, h: number): void {
  g.rect(x - 4, y - 4, w + 8, h + 10, '#3a2438').rect(x, y, w, h, b.floor);
  const d = shade(b.floor, 0.16); const l = light(b.floor, 0.14);
  if (b.id === 'laboratory' || b.id === 'archive') { for (let j = 0; j < h; j += 12) for (let i = 0; i < w; i += 12) if (((i + j) / 12) % 2) g.rect(x + i, y + j, Math.min(12, w - i), Math.min(12, h - j), l); }
  else for (let j = 0; j < h; j += 8) { g.rect(x, y + j + 7, w, 1, d).rect(x, y + j, w, 1, l); for (let i = (j / 8) % 2 ? 14 : 34; i < w; i += 42) g.rect(x + i, y + j, 1, 7, d); }
  g.rect(x, y, w, 5, shade(b.floor, 0.35)).rect(x, y + 5, w, 2, shade(b.floor, 0.2));
}

/** Roof and back wall of a house. */
function paintBack(b: Building, w: number): Px {
  const p = new Px(w + 12, 80);
  const { roof: c, wall } = b;
  // Wall.
  p.rect(6, 46, w, 34, wall).rect(6, 46, w, 7, shade(wall, 0.32)).rect(6, 53, w, 1, shade(wall, 0.18)).rect(6, 73, w, 7, shade(b.floor, 0.3)).rect(6, 73, w, 1, light(b.floor));
  for (let x = 20; x < w; x += 22) p.rect(6 + x, 54, 1, 19, shade(wall, 0.1));
  // Roof: rows of shingles, lighter to the top.
  for (let y = 14; y < 48; y++) {
    const row = Math.floor((y - 14) / 6);
    const base = mix(light(c, 0.2), shade(c, 0.12), (y - 14) / 34);
    p.rect(0, y, w + 12, 1, (y - 14) % 6 === 5 ? shade(base, 0.3) : (y - 14) % 6 === 0 ? light(base, 0.16) : base);
    if ((y - 14) % 6 < 5) for (let x = (row % 2) * 5; x < w + 12; x += 10) p.set(x, y, shade(base, 0.22));
  }
  p.rect(0, 12, w + 12, 3, light(c, 0.45)).rect(0, 15, w + 12, 1, shade(c, 0.3)).rect(0, 47, w + 12, 2, shade(c, 0.5));
  // Chimney.
  const ch = b.north ? 18 : w - 24;
  p.rect(ch, 2, 12, 14, '#b86a5c').rect(ch - 1, 1, 14, 3, '#d88c78').rect(ch + 6, 6, 5, 1, '#984c48').rect(ch + 1, 10, 5, 1, '#984c48');
  // Emblem.
  const cx = Math.floor(w / 2) + 6;
  p.ellipse(cx, 31, 13.4, 12.4, shade(c, 0.5)).ellipse(cx, 31, 12.4, 11.4, '#fff3dc');
  emblem(p, b.id, cx, 31, shade(c, 0.2));
  // Windows and what hangs on the wall.
  const door = b.north ? Math.floor((b.x * TILE + w / 2) / 16) * 16 - b.x * TILE + 14 : -100;
  if (b.north) p.rect(door - 9, 52, 18, 28, '#6a4038').rect(door - 7, 54, 14, 26, '#a8683c').rect(door - 7, 54, 14, 1, '#d09060').rect(door - 5, 57, 10, 8, '#ffe9b0').rect(door, 57, 1, 8, '#6a4038').rect(door + 4, 69, 2, 2, '#ffd36b');
  for (let x = 24; x < w - 6; x += b.id === 'studio' ? 34 : 45) {
    if (Math.abs(x + 6 - door) < 24) continue;
    if (Math.abs(x + 6 - cx) < 30 && !b.north) continue;
    p.rect(x, 54, 16, 15, '#6a4038').rect(x + 1, 55, 14, 13, '#ffe39c').rect(x + 1, 55, 14, 4, '#fff3c8').rect(x + 7, 55, 2, 13, '#6a4038').rect(x + 1, 61, 14, 1, '#6a4038').rect(x - 1, 69, 18, 2, '#d8a878');
  }
  if (b.id === 'hall') { p.rect(cx - 28, 52, 56, 20, '#8a5638').rect(cx - 26, 54, 52, 16, '#f8efdc'); for (let i = 0; i < 4; i++) p.rect(cx - 23 + i * 13, 57 + (i % 2) * 5, 8, 4, ['#f0a83c', '#6ab0d8', '#7cc06c', '#e8809c'][i]!); p.rect(cx - 15, 59, 5, 1, '#8a7a80').rect(cx - 2, 63, 5, 1, '#8a7a80').rect(cx + 11, 59, 5, 1, '#8a7a80'); }
  if (b.id === 'laboratory') { p.rect(cx - 26, 52, 52, 20, '#58607c').rect(cx - 24, 54, 48, 16, '#f4fafa'); for (let i = 0; i < 6; i++) p.rect(cx - 21 + i * 7, 68 - [5, 9, 7, 12, 10, 13][i]!, 5, [5, 9, 7, 12, 10, 13][i]!, i % 2 ? '#3fa8a4' : '#f0a83c'); }
  if (b.id === 'bureau') { const x = 60; p.rect(x, 52, 40, 20, '#8a5638').rect(x + 2, 54, 36, 16, '#d8a868').rect(x + 5, 56, 8, 6, '#fffaf0').rect(x + 18, 58, 7, 8, '#fffaf0').rect(x + 29, 56, 7, 6, '#ffe08a'); for (let i = 0; i < 18; i++) p.set(x + 9 + i, 57 + Math.floor(i / 4), '#d8483c'); for (let i = 0; i < 10; i++) p.set(x + 23 + i, 62 - Math.floor(i / 3), '#d8483c'); }
  if (b.id === 'workshop') { const x = w - 66; p.rect(x, 53, 42, 18, '#c09a70').rect(x, 53, 42, 1, '#e0c090'); p.art(x + 4, 56, ['g g', 'ggg', ' g ', ' g ', ' g ', ' g ', ' g '], { g: '#8890a8' }).art(x + 11, 56, ['rrrr', 'rrrr', ' w  ', ' w  ', ' w  ', ' w  ', ' w  '], { r: '#6a7088', w: '#a8683c' }).rect(x + 20, 58, 8, 8, '#4a80cc').rect(x + 22, 60, 4, 1, '#d8ecff').rect(x + 22, 63, 3, 1, '#d8ecff').rect(x + 32, 56, 2, 11, '#e8604c').rect(x + 36, 56, 2, 11, '#f0b040'); }
  p.outline('#3a2438');
  return p;
}

function emblem(p: Px, id: Building['id'], x: number, y: number, c: Color): void {
  switch (id) {
    case 'library': p.rect(x - 7, y - 4, 7, 9, c).rect(x + 1, y - 4, 7, 9, c).rect(x - 5, y - 2, 4, 1, '#fff3dc').rect(x + 3, y - 2, 4, 1, '#fff3dc').rect(x - 5, y + 1, 4, 1, '#fff3dc').rect(x + 3, y + 1, 4, 1, '#fff3dc'); break;
    case 'hall': p.ellipse(x, y, 8, 8, c).ellipse(x, y, 6, 6, '#fff3dc').rect(x, y - 4, 1, 5, c).rect(x, y, 4, 1, c); break;
    case 'laboratory': p.rect(x - 2, y - 7, 5, 1, c).rect(x - 1, y - 6, 3, 5, c); for (let i = 0; i < 7; i++) p.rect(x - 1 - i, y - 1 + i, 3 + i * 2, 1, c); p.dots('#fff3dc', [x - 1, y + 2], [x + 2, y + 3], [x, y + 4]); break;
    case 'workshop': p.ellipse(x, y, 6, 6, c).rect(x - 1, y - 8, 3, 17, c).rect(x - 8, y - 1, 17, 3, c).dots(c, [x - 5, y - 5], [x + 5, y - 5], [x - 5, y + 5], [x + 5, y + 5]).ellipse(x, y, 2.4, 2.4, '#fff3dc'); break;
    case 'studio': for (let i = 0; i < 9; i++) p.rect(x - 5 + i, y + 5 - i, 3, 2, c); p.rect(x - 7, y + 5, 4, 3, '#58b8d0'); break;
    case 'archive': p.rect(x - 7, y - 5, 15, 5, c).rect(x - 7, y + 1, 15, 5, c).rect(x - 2, y - 3, 5, 1, '#fff3dc').rect(x - 2, y + 3, 5, 1, '#fff3dc'); break;
    case 'bureau': for (let i = 0; i < 4; i++) p.rect(x - 7 + i, y - 1 + i, 2, 3, c); for (let i = 0; i < 9; i++) p.rect(x - 3 + i, y + 3 - i, 2, 3, c); break;
  }
}
