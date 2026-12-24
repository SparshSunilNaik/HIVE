import type { RoleId } from '../../src/shared/contracts.ts';
import { pick, rng } from '../../src/shared/random.ts';
import { Px, light, mix, shade, type Color } from './px.ts';

export const CELL_W = 22;
export const CELL_H = 28;
/** Row of the cell where the feet touch the ground. */
export const FEET = 27;

export const FRAMES = [
  'down', 'down1', 'down2', 'blink', 'up', 'up1', 'up2', 'side', 'side1', 'side2',
  'type1', 'type2', 'read1', 'read2', 'look1', 'look2', 'sit', 'sitBlink', 'nap', 'cheer1', 'cheer2', 'worry',
] as const;
export type Frame = (typeof FRAMES)[number];

const INK = '#3a2438';
const SKIN: Color[] = ['#ffe0c2', '#fbd0a8', '#f0b98a', '#d99a6c', '#b87650', '#8f5a3f', '#6b4232'];
const HAIR: Color[] = ['#4a3040', '#6b4030', '#96562f', '#c98342', '#f0c060', '#e07a45', '#b8443c', '#e8dcc8', '#8a8296', '#5a78b0', '#e88aa0', '#6a9a78'];
const HATS: Color[] = ['#e8604c', '#f0a83c', '#5a9ad0', '#7ab060', '#b880c8', '#f0e0c0'];

const STYLES = ['bowl', 'part', 'long', 'buns', 'curly', 'pony', 'tuft', 'sprout', 'braids', 'scarf', 'bob', 'swoop'] as const;
const EXTRAS = ['none', 'none', 'none', 'beanie', 'beret', 'straw', 'bow', 'flower', 'phones', 'cap'] as const;

interface Outfit { top: Color; accent: Color; legs: Color; kind: 'vest' | 'jacket' | 'cardigan' | 'coat' | 'hoodie' | 'neck' | 'overall' | 'apron' | 'robe' | 'post'; item: 'clipboard' | 'plan' | 'book' | 'flask' | 'spanner' | 'glass' | 'brush' | 'folder' | 'letter' | 'none' }

export const OUTFITS: Record<RoleId, Outfit> = {
  coordinator: { top: '#a8405c', accent: '#ffd36b', legs: '#4c3a52', kind: 'vest', item: 'clipboard' },
  planner: { top: '#2f9a94', accent: '#ffe9b8', legs: '#4c4660', kind: 'jacket', item: 'plan' },
  researcher: { top: '#4a80cc', accent: '#fff3dc', legs: '#5a4a62', kind: 'cardigan', item: 'book' },
  analyst: { top: '#f4eee4', accent: '#58b8d0', legs: '#5c6080', kind: 'coat', item: 'flask' },
  developer: { top: '#ee8434', accent: '#ffd9a0', legs: '#46587c', kind: 'hoodie', item: 'spanner' },
  critic: { top: '#524a66', accent: '#e8564c', legs: '#3c3448', kind: 'neck', item: 'none' },
  verifier: { top: '#54a45c', accent: '#fff0c0', legs: '#3f7a50', kind: 'overall', item: 'glass' },
  synthesizer: { top: '#f0869a', accent: '#fff4e4', legs: '#7a5468', kind: 'apron', item: 'brush' },
  archivist: { top: '#8c68c0', accent: '#f0d888', legs: '#584070', kind: 'robe', item: 'folder' },
  courier: { top: '#f2b632', accent: '#c8503c', legs: '#4a5a80', kind: 'post', item: 'letter' },
};

export interface Look { skin: Color; hair: Color; style: (typeof STYLES)[number]; extra: (typeof EXTRAS)[number]; extraColor: Color; glasses: boolean; freckles: boolean; outfit: Outfit; role: RoleId; tint: number; accent: Color | null }

/** The same seed always gives the same person. A custom role adds a coloured scarf. */
export function lookOf(seed: number, role: RoleId, accent: Color | null = null): Look {
  const r = rng(seed);
  const style = pick(r, STYLES);
  let extra: Look['extra'] = pick(r, EXTRAS);
  if (role === 'courier') extra = 'cap';
  if (style === 'buns' || style === 'sprout' || style === 'scarf') extra = extra === 'phones' ? 'phones' : 'none';
  if (role === 'developer' && r() < 0.5 && style !== 'scarf') extra = 'phones';
  if (role !== 'courier' && extra === 'cap') extra = 'beanie';
  return {
    skin: pick(r, SKIN), hair: pick(r, HAIR), style, extra, extraColor: role === 'courier' ? '#c8503c' : pick(r, HATS),
    glasses: role === 'critic' || r() < 0.18, freckles: r() < 0.25, outfit: OUTFITS[role], role, tint: (r() - 0.5) * 0.3, accent,
  };
}

type Dir = 'down' | 'up' | 'side';
interface Pose { dir: Dir; step?: 0 | 1 | 2; eyes?: 'open' | 'closed' | 'happy' | 'low' | 'wide'; arms?: 'rest' | 'type1' | 'type2' | 'up' | 'hold' | 'look'; sit?: boolean; bob?: number; item?: boolean; page?: 0 | 1 }

const POSES: Record<Frame, Pose> = {
  down: { dir: 'down', item: true }, down1: { dir: 'down', step: 1, bob: -1, item: true }, down2: { dir: 'down', step: 2, bob: -1, item: true }, blink: { dir: 'down', eyes: 'closed', item: true },
  up: { dir: 'up' }, up1: { dir: 'up', step: 1, bob: -1 }, up2: { dir: 'up', step: 2, bob: -1 },
  side: { dir: 'side', item: true }, side1: { dir: 'side', step: 1, bob: -1, item: true }, side2: { dir: 'side', step: 2, item: true },
  type1: { dir: 'up', arms: 'type1' }, type2: { dir: 'up', arms: 'type2', bob: 0 },
  read1: { dir: 'down', arms: 'hold', eyes: 'low', page: 0 }, read2: { dir: 'down', arms: 'hold', eyes: 'low', page: 1 },
  look1: { dir: 'side', arms: 'look' }, look2: { dir: 'side', arms: 'look', bob: 1 },
  sit: { dir: 'down', sit: true }, sitBlink: { dir: 'down', sit: true, eyes: 'closed' }, nap: { dir: 'down', sit: true, eyes: 'closed', bob: 1 },
  cheer1: { dir: 'down', arms: 'up', eyes: 'happy' }, cheer2: { dir: 'down', arms: 'up', eyes: 'happy', bob: -2 },
  worry: { dir: 'down', eyes: 'wide' },
};

export function drawPerson(look: Look, frame: Frame): Px {
  const pose = POSES[frame];
  const p = new Px(CELL_W, CELL_H);
  const bob = (pose.bob ?? 0) + (pose.sit ? 2 : 0);
  const jump = frame === 'cheer2' ? -2 : 0;
  // Origin: x is the left edge of the 12-pixel head, y its top.
  const X = 5;
  const Y = 8 + (jump ? jump : bob);
  legs(p, look, pose, X, 8 + jump);
  body(p, look, pose, X, Y);
  head(p, look, pose, X, Y);
  p.outline(INK);
  return p;
}

function legs(p: Px, look: Look, pose: Pose, X: number, Y: number): void {
  const { legs: c } = look.outfit;
  const shoe = shade(c, 0.55);
  if (pose.sit) {
    // Knees forward, feet dangling.
    p.rect(X + 2, Y + 17, 3, 2, c).rect(X + 7, Y + 17, 3, 2, c).rect(X + 2, Y + 18, 3, 1, shoe).rect(X + 7, Y + 18, 3, 1, shoe);
    return;
  }
  const s = pose.step ?? 0;
  if (pose.dir === 'side') {
    if (s === 0) p.rect(X + 4, Y + 15, 4, 3, c).rect(X + 4, Y + 18, 5, 1, shoe);
    else if (s === 1) p.rect(X + 3, Y + 15, 3, 2, c).rect(X + 7, Y + 15, 2, 3, c).rect(X + 1, Y + 17, 3, 1, shoe).rect(X + 7, Y + 18, 3, 1, shoe);
    else p.rect(X + 4, Y + 15, 4, 2, c).rect(X + 3, Y + 17, 2, 1, shoe).rect(X + 6, Y + 17, 2, 1, c).rect(X + 6, Y + 18, 3, 1, shoe);
    return;
  }
  const L = s === 1 ? 1 : 0;
  const R = s === 2 ? 1 : 0;
  p.rect(X + 3, Y + 15, 2, 3 - L, c).rect(X + 7, Y + 15, 2, 3 - R, c);
  p.rect(X + 3, Y + 18 - L, 2, 1, shoe).rect(X + 7, Y + 18 - R, 2, 1, shoe);
}

function body(p: Px, look: Look, pose: Pose, X: number, Y: number): void {
  const o = look.outfit;
  const top = look.tint > 0 ? light(o.top, look.tint) : shade(o.top, -look.tint);
  const dark = shade(top, 0.25);
  const side = pose.dir === 'side';
  const x = side ? X + 3 : X + 2;
  const w = side ? 6 : 8;
  p.rect(x, Y + 10, w, 6, top).rect(x, Y + 15, w, 1, dark).rect(x + w - 1, Y + 10, 1, 6, dark);
  if (o.kind === 'robe') p.rect(x, Y + 16, w, 1, dark).rect(x, Y + 15, w, 1, top);
  if (o.kind === 'coat') p.rect(x, Y + 16, w, 1, shade(top, 0.15));

  const front = pose.dir === 'down';
  if (front) {
    const c = X + 5;
    switch (o.kind) {
      case 'vest': p.rect(c - 1, Y + 10, 4, 5, '#fff6e6').rect(c, Y + 11, 2, 3, o.accent).dots(o.accent, [x + 1, Y + 13]); break;
      case 'jacket': p.rect(c, Y + 10, 2, 5, o.accent).dots(dark, [c - 1, Y + 11], [c + 2, Y + 11]); break;
      case 'cardigan': p.rect(c, Y + 10, 2, 5, o.accent).dots(light(top), [c - 1, Y + 11], [c - 1, Y + 13]); break;
      case 'coat': p.rect(c - 1, Y + 10, 4, 5, o.accent).dots('#d8d0cc', [c - 2, Y + 13], [c + 3, Y + 13]); break;
      case 'hoodie': p.rect(c - 1, Y + 10, 4, 1, dark).rect(c - 1, Y + 13, 4, 2, light(top, 0.2)).dots('#fff6e6', [c, Y + 11], [c + 1, Y + 12]); break;
      case 'neck': p.rect(c - 1, Y + 10, 4, 1, light(top, 0.25)).rect(x + 1, Y + 11, 6, 1, o.accent).rect(c + 2, Y + 12, 1, 3, o.accent); break;
      case 'overall': p.rect(x, Y + 10, w, 2, o.accent).rect(c - 1, Y + 11, 4, 4, top).dots('#ffd36b', [c - 1, Y + 11], [c + 2, Y + 11]); break;
      case 'apron': p.rect(c - 1, Y + 11, 4, 5, o.accent).dots('#58b8d0', [c, Y + 13]).dots('#f0b040', [c + 1, Y + 14]); break;
      case 'robe': p.rect(c, Y + 10, 2, 6, o.accent).dots(dark, [c - 1, Y + 14], [c + 2, Y + 14]); break;
      case 'post': for (let i = 0; i < 6; i++) p.set(x + 1 + i, Y + 10 + Math.min(4, i), o.accent); p.dots('#fff6e6', [x + 1, Y + 12]); break;
    }
  } else if (pose.dir === 'up') {
    if (o.kind === 'overall') p.rect(x, Y + 10, w, 2, o.accent).dots(top, [x + 2, Y + 10], [x + 5, Y + 10], [x + 2, Y + 11], [x + 5, Y + 11]);
    if (o.kind === 'apron') p.rect(x + 2, Y + 13, 4, 1, o.accent);
    if (o.kind === 'hoodie') p.rect(x + 2, Y + 10, 4, 2, dark);
    if (o.kind === 'post') p.rect(x + 1, Y + 12, 6, 4, '#a0643c').rect(x + 1, Y + 12, 6, 1, '#c0845c');
  } else {
    if (o.kind === 'overall') p.rect(x, Y + 10, w, 2, o.accent);
    if (o.kind === 'post') p.rect(X + 1, Y + 12, 3, 4, '#a0643c').rect(X + 1, Y + 12, 3, 1, '#c0845c');
  }
  if (look.accent) p.rect(x, Y + 10, w, 1, look.accent).rect(front ? x + 5 : x + 1, Y + 11, 1, 2, look.accent);

  // Arms.
  const sleeve = o.kind === 'overall' ? o.accent : o.kind === 'vest' ? '#fff6e6' : top;
  const arm = shade(sleeve, 0.14);
  const hand = look.skin;
  const s = pose.step ?? 0;
  switch (pose.arms ?? 'rest') {
    case 'rest':
      if (side) { const d = s === 1 ? 1 : s === 2 ? -1 : 0; p.rect(X + 5, Y + 11, 2, 3, arm).rect(X + 5 + d, Y + 13, 2, 1, arm).rect(X + 5 + d, Y + 14, 2, 1, hand); }
      else { p.rect(X + 1, Y + 11, 1, 3, arm).rect(X + 10, Y + 11, 1, 3, arm).set(X + 1, Y + 14 - (s === 1 ? 1 : 0), hand).set(X + 10, Y + 14 - (s === 2 ? 1 : 0), hand); }
      break;
    case 'type1': p.rect(X + 1, Y + 10, 1, 3, arm).rect(X + 10, Y + 11, 1, 3, arm).set(X + 1, Y + 9, hand).set(X + 10, Y + 10, hand); break;
    case 'type2': p.rect(X + 1, Y + 11, 1, 3, arm).rect(X + 10, Y + 10, 1, 3, arm).set(X + 1, Y + 10, hand).set(X + 10, Y + 9, hand); break;
    case 'up': p.rect(X, Y + 8, 2, 3, arm).rect(X + 10, Y + 8, 2, 3, arm).rect(X - 1, Y + 6, 2, 2, hand).rect(X + 11, Y + 6, 2, 2, hand); break;
    case 'hold': p.rect(X + 1, Y + 11, 1, 2, arm).rect(X + 10, Y + 11, 1, 2, arm); break;
    case 'look': p.rect(X + 7, Y + 11, 3, 2, arm).rect(X + 10, Y + 10, 1, 2, hand); break;
  }
  if (pose.arms === 'hold') {
    const cover = o.kind === 'cardigan' ? '#c8503c' : shade(o.top, 0.1);
    p.rect(X + 1, Y + 11, 10, 5, cover).rect(X + 2, Y + 10, 4, 5, '#fffaf0').rect(X + 6, Y + 10, 4, 5, '#f2e6d0').rect(X + 5, Y + 10, 1, 5, '#d8c4a8');
    p.dots('#a89a94', [X + 3, Y + 11], [X + 4, Y + 11], [X + 3, Y + 13], [X + 7, Y + 11], [X + 8, Y + 11], [X + 7, Y + 13], [X + 8, Y + 13]);
    if (pose.page) p.rect(X + 6, Y + 9, 2, 5, '#ffffff');
    p.set(X, Y + 13, hand).set(X + 11, Y + 13, hand);
  }
  if (pose.arms === 'look') glass(p, X + 10, Y + 5);
  if (pose.item && (pose.arms ?? 'rest') === 'rest') item(p, o.item, side ? X + 7 : X + 10, Y + 10);
}

function glass(p: Px, x: number, y: number): void {
  p.art(x, y, [' gg ', 'gwwg', 'gwwg', ' gg ', ' b  '], { g: '#e0a83c', w: '#cdeef5', b: '#8a5a3a' }).set(x + 1, y + 1, '#ffffff');
}

function item(p: Px, kind: Outfit['item'], x: number, y: number): void {
  switch (kind) {
    case 'clipboard': p.rect(x, y, 5, 6, '#a86c40').rect(x + 1, y + 1, 3, 4, '#fffaf0').rect(x + 1, y, 3, 1, '#d8d8e0').dots('#8a7a80', [x + 1, y + 2], [x + 2, y + 2], [x + 1, y + 4], [x + 2, y + 4]); break;
    case 'plan': p.rect(x + 1, y - 1, 2, 7, '#f4e6c8').rect(x + 1, y + 2, 2, 1, '#e8604c').set(x + 1, y - 1, '#d0b890'); break;
    case 'book': p.rect(x, y + 1, 4, 5, '#c8503c').rect(x + 1, y + 1, 3, 1, '#fffaf0').rect(x + 1, y + 3, 2, 1, '#ffd36b'); break;
    case 'flask': p.rect(x + 1, y, 2, 2, '#e8f4f8').rect(x, y + 2, 4, 4, '#e8f4f8').rect(x, y + 3, 4, 3, '#7ce0a8').set(x + 1, y + 4, '#d8ffe8'); break;
    case 'spanner': p.art(x, y, ['g g', 'ggg', ' g ', ' g ', ' g '], { g: '#b8bccc' }); break;
    case 'glass': glass(p, x, y + 1); break;
    case 'brush': p.rect(x + 1, y + 1, 1, 5, '#a86c40').rect(x + 1, y - 1, 1, 2, '#58b8d0'); break;
    case 'folder': p.rect(x, y + 1, 5, 5, '#f0c060').rect(x, y, 2, 1, '#f0c060').rect(x + 1, y + 1, 4, 1, '#fffaf0'); break;
    case 'letter': case 'none': break;
  }
}

function head(p: Px, look: Look, pose: Pose, X: number, Y: number): void {
  const { skin } = look;
  const edge = shade(skin, 0.14);
  p.rect(X + 1, Y, 10, 10, skin).rect(X, Y + 1, 12, 8, skin).rect(X + 1, Y + 9, 10, 1, edge);
  if (pose.dir === 'down') face(p, look, pose, X, Y);
  if (pose.dir === 'side') {
    const eye = '#33202f';
    if (pose.eyes === 'closed') p.rect(X + 8, Y + 6, 2, 1, eye);
    else p.rect(X + 8, Y + 4, 2, 3, eye).set(X + 9, Y + 4, '#ffffff');
    p.rect(X + 9, Y + 8, 2, 1, blush(skin)).set(X + 11, Y + 7, edge);
    if (look.glasses) { const g = frames(look); p.rect(X + 8, Y + 3, 2, 1, g).rect(X + 7, Y + 4, 1, 3, g).rect(X + 10, Y + 4, 1, 3, g).rect(X + 4, Y + 4, 3, 1, g).rect(X + 8, Y + 7, 2, 1, g); }
  }
  hair(p, look, pose.dir, X, Y);
  extra(p, look, pose.dir, X, Y);
}

/** Light frames on dark skin and dark frames on light skin, so that glasses always read as glasses. */
const frames = (look: Look): Color => (look.role === 'critic' ? '#e0405c' : SKIN.indexOf(look.skin) >= 4 ? '#f4cf74' : '#5a4460');
const blush = (skin: Color): Color => mix(skin, '#e8504c', 0.4);

function face(p: Px, look: Look, pose: Pose, X: number, Y: number): void {
  const eye = '#33202f';
  const cheek = blush(look.skin);
  const L = X + 2; const R = X + 8;
  const y = Y + 5;
  switch (pose.eyes ?? 'open') {
    case 'open': case 'wide':
      p.rect(L, y, 2, 3, eye).rect(R, y, 2, 3, eye).set(L, y, '#ffffff').set(R, y, '#ffffff').set(L + 1, y + 2, '#6a4660').set(R + 1, y + 2, '#6a4660');
      if (pose.eyes === 'wide') p.set(L, y - 2, eye).set(R + 1, y - 2, eye);
      break;
    case 'closed': p.rect(L, y + 1, 2, 1, eye).rect(R, y + 1, 2, 1, eye); break;
    case 'low': p.rect(L, y + 1, 2, 2, eye).rect(R, y + 1, 2, 2, eye).rect(L, y, 2, 1, shade(look.skin, 0.2)).rect(R, y, 2, 1, shade(look.skin, 0.2)); break;
    case 'happy': p.dots(eye, [L - 1, y + 2], [L, y + 1], [L + 1, y + 1], [L + 2, y + 2], [R - 1, y + 2], [R, y + 1], [R + 1, y + 1], [R + 2, y + 2]); break;
  }
  p.rect(X + 1, Y + 8, 2, 1, cheek).rect(X + 9, Y + 8, 2, 1, cheek);
  if (look.freckles) p.dots(shade(look.skin, 0.3), [X + 5, Y + 6], [X + 1, Y + 7], [X + 10, Y + 7]);
  if (pose.eyes === 'happy') p.rect(X + 5, Y + 8, 2, 1, '#8a3040').set(X + 5, Y + 9, '#e8707c').set(X + 6, Y + 9, '#e8707c');
  else if (pose.eyes === 'wide') p.rect(X + 5, Y + 8, 2, 2, '#8a4048');
  else p.rect(X + 5, Y + 8, 2, 1, shade(look.skin, 0.5)).set(X + 4, Y + 7, shade(look.skin, 0.34)).set(X + 7, Y + 7, shade(look.skin, 0.34));
  if (look.glasses) {
    const g = frames(look);
    // Rounded frames: the corners stay open.
    for (const x of [L - 1, R - 1]) p.rect(x + 1, y - 1, 2, 1, g).rect(x + 1, y + 3, 2, 1, g).rect(x, y, 1, 3, g).rect(x + 3, y, 1, 3, g);
    p.rect(X + 5, y + 1, 2, 1, g);
  }
}

function hair(p: Px, look: Look, dir: Dir, X: number, Y: number): void {
  const c = look.style === 'scarf' ? look.extraColor : look.hair;
  const d = shade(c, 0.28);
  const l = light(c, 0.32);
  const s = look.style;
  const crown = () => { p.rect(X + 1, Y - 1, 10, 3, c).rect(X, Y, 12, 3, c); };

  if (dir === 'up') {
    crown();
    p.rect(X, Y + 2, 12, 6, c).rect(X + 1, Y + 8, 10, s === 'tuft' || s === 'swoop' ? 0 : 1, d).rect(X, Y + 6, 12, 1, d);
    p.rect(X + 3, Y, 4, 1, l).set(X + 2, Y + 1, l);
    if (s === 'long' || s === 'scarf') p.rect(X, Y + 7, 12, 5, c).rect(X + 1, Y + 12, 10, 1, d);
    if (s === 'bob' || s === 'curly') p.rect(X, Y + 7, 12, 3, c).rect(X, Y + 9, 12, 1, d);
    if (s === 'pony') p.rect(X + 4, Y + 3, 4, 2, look.extraColor).rect(X + 4, Y + 5, 4, 8, c).rect(X + 5, Y + 13, 2, 1, d);
  } else if (dir === 'side') {
    crown();
    p.rect(X, Y + 2, 6, 5, c).rect(X, Y + 6, 4, 2, d).rect(X + 9, Y + 2, 3, 1, c).rect(X + 6, Y + 2, 3, 1, c).rect(X + 4, Y, 4, 1, l);
    if (s === 'long' || s === 'scarf') p.rect(X, Y + 6, 4, 6, c).rect(X, Y + 11, 4, 1, d);
    if (s === 'bob' || s === 'curly') p.rect(X, Y + 6, 5, 3, c).rect(X, Y + 8, 5, 1, d);
    if (s === 'pony') p.rect(X - 2, Y + 3, 2, 6, c).set(X - 1, Y + 9, d).rect(X, Y + 3, 1, 2, look.extraColor);
    if (s === 'scarf') p.rect(X + 9, Y + 2, 3, 1, c).rect(X + 4, Y + 7, 3, 3, c);
  } else {
    crown();
    p.rect(X + 3, Y, 4, 1, l).set(X + 2, Y + 1, l);
    // Sides that frame the face.
    p.rect(X, Y + 2, 1, 4, c).rect(X + 11, Y + 2, 1, 4, d);
    switch (s) {
      case 'bowl': p.rect(X, Y + 2, 12, 2, c).rect(X + 1, Y + 3, 10, 1, d); break;
      case 'part': p.rect(X, Y + 2, 5, 2, c).rect(X, Y + 3, 3, 1, d).rect(X + 8, Y + 2, 4, 1, c).rect(X + 10, Y + 3, 2, 1, d); break;
      case 'long': p.rect(X, Y + 2, 4, 2, c).rect(X + 8, Y + 2, 4, 2, c).rect(X - 1, Y + 2, 2, 11, c).rect(X + 11, Y + 2, 2, 11, c).rect(X - 1, Y + 12, 2, 1, d).rect(X + 11, Y + 12, 2, 1, d); break;
      case 'buns': p.rect(X, Y + 2, 3, 2, c).rect(X + 9, Y + 2, 3, 2, c).rect(X + 4, Y + 2, 4, 1, c); break;
      case 'curly': p.rect(X, Y + 2, 12, 1, c); for (let i = 0; i < 6; i++) p.set(X + i * 2, Y + 3, i % 2 ? d : c).set(X + i * 2 + 1, Y - 2, c); p.rect(X - 1, Y + 1, 2, 7, c).rect(X + 11, Y + 1, 2, 7, c).dots(d, [X - 1, Y + 4], [X + 12, Y + 5], [X, Y + 7], [X + 11, Y + 7]); break;
      case 'pony': p.rect(X, Y + 2, 6, 2, c).rect(X + 6, Y + 2, 3, 1, c).rect(X + 12, Y + 1, 2, 6, c).set(X + 12, Y + 7, d).rect(X + 11, Y + 1, 1, 2, look.extraColor); break;
      case 'tuft': p.rect(X + 1, Y + 2, 10, 1, c).dots(c, [X + 2, Y + 3], [X + 5, Y + 3], [X + 8, Y + 3]).rect(X + 3, Y - 3, 2, 2, c).rect(X + 6, Y - 4, 2, 3, c).rect(X + 9, Y - 2, 1, 1, c); break;
      case 'sprout': p.rect(X + 1, Y + 2, 10, 1, c).rect(X, Y + 2, 3, 2, c).rect(X + 9, Y + 2, 3, 2, c); break;
      case 'braids': p.rect(X, Y + 2, 5, 2, c).rect(X + 7, Y + 2, 5, 2, c); for (const x of [X - 1, X + 11]) p.rect(x, Y + 6, 2, 7, c).dots(d, [x, Y + 8], [x + 1, Y + 10]).rect(x, Y + 12, 2, 1, look.extraColor); break;
      case 'scarf': p.rect(X, Y + 2, 12, 1, c).rect(X, Y + 2, 2, 8, c).rect(X + 10, Y + 2, 2, 8, c).rect(X + 1, Y + 9, 10, 2, c).rect(X + 2, Y + 10, 8, 1, d); break;
      case 'bob': p.rect(X, Y + 2, 12, 1, c).rect(X, Y + 3, 4, 1, c).rect(X - 1, Y + 2, 2, 7, c).rect(X + 11, Y + 2, 2, 7, c).rect(X - 1, Y + 8, 2, 1, d).rect(X + 11, Y + 8, 2, 1, d); break;
      case 'swoop': p.rect(X, Y + 2, 9, 1, c).rect(X, Y + 3, 6, 1, c).rect(X, Y + 4, 2, 1, d).rect(X + 8, Y - 2, 3, 1, c); break;
    }
  }
  if (s === 'buns') for (const x of [X - 1, X + 9]) p.round(x, Y - 4, 4, 4, c).set(x + 1, Y - 3, l);
  if (s === 'sprout') p.rect(X + 5, Y - 3, 1, 2, '#5a8a48').rect(X + 6, Y - 5, 3, 2, '#9cdc68').rect(X + 3, Y - 4, 2, 2, '#b8ec84');
}

function extra(p: Px, look: Look, dir: Dir, X: number, Y: number): void {
  const c = look.extraColor;
  const d = shade(c, 0.25);
  switch (look.extra) {
    case 'beanie': p.rect(X + 1, Y - 3, 10, 3, c).rect(X, Y - 1, 12, 3, c).rect(X, Y + 1, 12, 1, d).rect(X + 5, Y - 5, 2, 2, '#fff3dc').rect(X + 3, Y - 2, 1, 2, light(c)).rect(X + 7, Y - 2, 1, 2, light(c)); break;
    case 'beret': p.rect(X, Y - 2, 11, 3, c).rect(X - 1, Y - 1, 12, 2, c).rect(X + 1, Y + 1, 10, 1, d).set(X + 5, Y - 3, d).rect(X + 2, Y - 2, 3, 1, light(c)); break;
    case 'straw': p.rect(X + 2, Y - 3, 8, 3, '#f0cc78').rect(X - 2, Y, 16, 2, '#f0cc78').rect(X - 2, Y + 1, 16, 1, '#d0a050').rect(X + 2, Y - 1, 8, 1, c); break;
    case 'bow': if (dir !== 'side') p.rect(X + 7, Y - 2, 2, 3, c).rect(X + 10, Y - 2, 2, 3, c).set(X + 9, Y - 1, d); break;
    case 'flower': if (dir !== 'up') p.dots('#fff3dc', [X + 9, Y - 1], [X + 8, Y], [X + 10, Y], [X + 9, Y + 1]).set(X + 9, Y, '#f0b040'); break;
    case 'phones':
      p.rect(X + 1, Y - 2, 10, 1, '#4a4460');
      if (dir === 'side') p.round(X + 3, Y + 3, 4, 5, '#4a4460').rect(X + 4, Y + 4, 2, 3, c).rect(X + 4, Y - 1, 1, 4, '#4a4460');
      else p.rect(X - 1, Y + 3, 2, 4, c).rect(X + 11, Y + 3, 2, 4, c).rect(X - 1, Y - 1, 1, 4, '#4a4460').rect(X + 12, Y - 1, 1, 4, '#4a4460');
      break;
    case 'cap':
      p.rect(X + 1, Y - 3, 10, 3, c).rect(X, Y - 1, 12, 2, c).rect(X, Y, 12, 1, '#ffd36b');
      if (dir === 'down') p.rect(X, Y + 1, 12, 1, d).rect(X + 5, Y - 2, 2, 2, '#fff3dc');
      if (dir === 'side') p.rect(X + 8, Y + 1, 6, 1, d);
      break;
    case 'none': break;
  }
}
