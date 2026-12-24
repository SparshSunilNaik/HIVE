import { rng, type Rng } from '../../src/shared/random.ts';
import { Px, light, mix, shade, type Color } from './px.ts';

const INK = '#3a2438';
const WOOD = '#b87a4a';
const DARK_WOOD = '#8a5638';
const PAPER = '#fffaf0';
const BOOKS: Color[] = ['#d8584c', '#4a80cc', '#f0b040', '#5aa860', '#9068c0', '#f4e6c8', '#e0869a', '#3f9a94'];

const make = (w: number, h: number, draw: (p: Px) => void, ink: Color | null = INK): Px => { const p = new Px(w, h); draw(p); return ink ? p.outline(ink) : p; };

// ── Furniture ────────────────────────────────────────────────────────────

function table(p: Px, x: number, y: number, w: number, h: number, c: Color = WOOD): void {
  p.rect(x, y, w, h, c).rect(x, y, w, 1, light(c)).rect(x, y + h, w, 3, shade(c, 0.35)).rect(x + 1, y + h + 3, 2, 4, shade(c, 0.5)).rect(x + w - 3, y + h + 3, 2, 4, shade(c, 0.5));
}

export const computerDesk = (n: number): Px => make(30, 30, (p) => {
  table(p, 1, 15, 28, 7);
  const screen = ['#2c4a5c', '#33405c', '#2c5048'][n % 3]!;
  p.round(7, 2, 16, 12, '#e8dcd0').rect(9, 4, 12, 8, screen).rect(13, 14, 4, 2, '#c8b8b0');
  const r = rng(n * 17 + 3);
  const inks = ['#ffd36b', '#8ce0c0', '#f09a8c', '#a8d0f8'];
  for (let i = 0; i < 4; i++) p.rect(10 + (i % 2) * 2, 5 + i * 2, 2 + Math.floor(r() * 6), 1, inks[Math.floor(r() * 4)]!);
  p.rect(9, 17, 11, 2, '#f4ece0').rect(10, 18, 9, 1, '#c8b8b0');
  if (n % 2) p.rect(24, 13, 3, 4, '#e8604c').set(27, 14, '#e8604c').rect(24, 13, 3, 1, '#6a4030');
  else p.rect(3, 12, 3, 5, '#d08850').rect(2, 8, 5, 4, '#6ab060').set(4, 7, '#8cd078');
});

export const readingTable = (n: number): Px => make(34, 24, (p) => {
  table(p, 1, 8, 32, 7, '#c48a56');
  p.rect(2, 6, 5, 4, BOOKS[n % 8]!).rect(2, 5, 5, 1, PAPER).rect(3, 3, 4, 2, BOOKS[(n + 3) % 8]!).rect(3, 2, 4, 1, PAPER);
  p.rect(13, 11, 7, 3, PAPER).rect(16, 11, 1, 3, '#d8c4a8');
  p.rect(28, 7, 3, 3, '#6a5a48').rect(29, 4, 1, 3, '#6a5a48').rect(27, 1, 6, 4, '#5aa87c').rect(28, 4, 4, 1, '#fff0a8');
});

export const labBench = (n: number): Px => make(30, 28, (p) => {
  table(p, 1, 13, 28, 7, '#dce4e8');
  const liquids = ['#7ce0a8', '#f08aa8', '#7ac4f0', '#ffd36b'];
  if (n % 2 === 0) {
    p.rect(5, 3, 2, 4, '#e8f6fa').rect(3, 7, 6, 6, '#e8f6fa').rect(3, 9, 6, 4, liquids[n % 4]!).set(4, 10, '#ffffff');
    p.rect(13, 6, 3, 7, '#e8f6fa').rect(13, 8, 3, 5, liquids[(n + 1) % 4]!).rect(18, 8, 3, 5, '#e8f6fa').rect(18, 10, 3, 3, liquids[(n + 2) % 4]!);
    p.rect(24, 10, 3, 3, '#58607c').rect(25, 5, 1, 5, '#58607c').rect(23, 4, 3, 2, '#58607c');
  } else {
    p.round(5, 1, 17, 11, '#ece4dc').rect(7, 3, 13, 7, '#274858');
    p.dots('#7ce0a8', [7, 8], [8, 7], [9, 7], [10, 5], [11, 6], [12, 4], [13, 5], [14, 3], [15, 5], [16, 4], [17, 6], [18, 5], [19, 3]).rect(12, 12, 3, 1, '#c8b8b0');
    p.rect(24, 9, 3, 4, PAPER);
  }
});

export const inspectionDesk = (n: number): Px => make(30, 26, (p) => {
  table(p, 1, 11, 28, 7, '#9c7450');
  p.rect(9, 9, 8, 6, PAPER).rect(10, 10, 5, 1, '#a89a94').rect(10, 12, 6, 1, '#a89a94').dots('#54a45c', [15, 14], [16, 13], [14, 13]);
  p.rect(3, 6, 2, 7, '#5a4a58').rect(3, 4, 6, 2, '#5a4a58').rect(7, 5, 4, 3, '#54a45c').rect(8, 8, 2, 1, '#fff0a8');
  if (n % 2) p.rect(21, 7, 5, 6, '#c8503c').rect(22, 4, 3, 3, '#a86c40'); // stamp
  else p.rect(20, 10, 7, 4, '#f0c060').rect(20, 9, 3, 1, '#f0c060').rect(21, 10, 6, 1, PAPER);
});

export const easel = (n: number): Px => make(26, 34, (p) => {
  p.rect(5, 26, 2, 7, DARK_WOOD).rect(19, 26, 2, 7, DARK_WOOD).rect(12, 1, 2, 4, DARK_WOOD).rect(3, 25, 20, 2, WOOD);
  p.rect(2, 4, 22, 21, PAPER).rect(2, 24, 22, 1, '#e0d0b8');
  const r = rng(n + 40);
  if (n % 3 === 0) { p.rect(4, 6, 18, 9, '#9ad4f0').rect(4, 13, 18, 9, '#8cc870').ellipse(17, 10, 2, 2, '#ffd36b').rect(7, 11, 5, 6, '#e8806c').rect(6, 10, 7, 1, '#a8504c'); }
  else if (n % 3 === 1) { p.rect(5, 6, 10, 2, '#e0869a'); for (let i = 0; i < 5; i++) p.rect(5, 10 + i * 3, 8 + Math.floor(r() * 8), 1, '#a89a94'); p.rect(16, 6, 5, 5, '#7ac4f0'); }
  else { for (let i = 0; i < 5; i++) p.rect(5 + i * 3, 20 - i * 2 - Math.floor(r() * 3), 2, 3 + i * 2, BOOKS[i]!); p.rect(4, 22, 17, 1, INK); }
  p.rect(6, 25, 2, 2, '#e8604c').rect(10, 25, 2, 2, '#ffd36b').rect(14, 25, 2, 2, '#58b8d0');
});

export const cabinet = (n: number): Px => make(26, 34, (p) => {
  const c = ['#8c74b4', '#7a88b0', '#9c80a8'][n % 3]!;
  p.rect(2, 5, 22, 25, c).rect(2, 5, 22, 1, light(c)).rect(3, 30, 3, 2, shade(c, 0.5)).rect(20, 30, 3, 2, shade(c, 0.5));
  for (let i = 0; i < 3; i++) p.rect(4, 8 + i * 7, 18, 6, light(c, 0.18)).rect(4, 13 + i * 7, 18, 1, shade(c)).rect(10, 10 + i * 7, 6, 1, '#ffd36b').rect(5, 9 + i * 7, 3, 2, PAPER);
  if (n % 2) p.rect(5, 1, 7, 4, '#d0a060').rect(5, 2, 7, 1, PAPER);
  else p.rect(14, 1, 3, 4, '#d08850').rect(12, 0, 7, 2, '#6ab060');
});

export const bookshelf = (n: number, w = 32): Px => make(w, 38, (p) => {
  p.rect(1, 1, w - 2, 35, DARK_WOOD).rect(1, 1, w - 2, 2, WOOD).rect(1, 1, w - 2, 1, light(WOOD));
  const r = rng(n * 91 + 5);
  for (let s = 0; s < 3; s++) {
    const y = 4 + s * 11;
    p.rect(3, y, w - 6, 9, '#5a3440').rect(3, y + 9, w - 6, 1, WOOD);
    for (let x = 3; x < w - 5;) {
      const bw = 2 + Math.floor(r() * 2);
      const bh = 5 + Math.floor(r() * 4);
      if (r() < 0.1) { x += 2; continue; }
      const c = BOOKS[Math.floor(r() * BOOKS.length)]!;
      if (x + bw > w - 3) break;
      p.rect(x, y + 9 - bh, bw, bh, c).rect(x, y + 9 - bh, 1, bh, light(c)).set(x + bw - 1, y + 11 - bh, PAPER);
      x += bw;
    }
  }
});

export const archiveShelf = (n: number): Px => make(34, 38, (p) => {
  p.rect(1, 1, 32, 35, '#7a5c8c').rect(1, 1, 32, 1, '#a888b8');
  const r = rng(n * 37 + 9);
  for (let s = 0; s < 3; s++) {
    const y = 4 + s * 11;
    p.rect(3, y, 28, 9, '#4c3858').rect(3, y + 9, 28, 1, '#a888b8');
    for (let i = 0; i < 3; i++) { const c = ['#d8a868', '#c89058', '#e0bc84'][Math.floor(r() * 3)]!; if (r() < 0.9) p.rect(4 + i * 9, y + 2, 8, 7, c).rect(4 + i * 9, y + 2, 8, 1, light(c)).rect(6 + i * 9, y + 4, 4, 2, PAPER); }
  }
});

export const server = (): Px => make(20, 36, (p) => {
  p.rect(1, 1, 18, 33, '#4c5470').rect(1, 1, 18, 1, '#7c88a8');
  for (let i = 0; i < 5; i++) p.rect(3, 4 + i * 6, 14, 4, '#2e3450').dots(['#7ce0a8', '#ffd36b', '#f08a7c'][i % 3]!, [4, 5 + i * 6], [6, 5 + i * 6]).rect(10, 5 + i * 6, 6, 1, '#7c88a8');
});

export const plant = (n: number): Px => make(16, 24, (p) => {
  const g = ['#5aa860', '#6cb858', '#4c9870'][n % 3]!;
  p.rect(4, 16, 8, 6, '#d08050').rect(3, 15, 10, 2, '#e09868').rect(5, 21, 6, 1, '#a85c3c');
  if (n % 2) { p.ellipse(8, 9, 5.5, 6, g).dots(light(g), [5, 6], [6, 5], [9, 7], [7, 9], [11, 10]).dots(shade(g), [10, 12], [6, 13], [12, 8]); }
  else { p.rect(7, 4, 2, 11, g).ellipse(4, 7, 2.4, 4, g).ellipse(11, 6, 2.4, 4, light(g, 0.15)).ellipse(8, 3, 2, 3, light(g)).set(4, 5, light(g)); }
});

export const crate = (): Px => make(16, 16, (p) => { p.rect(1, 2, 14, 12, '#c89058').rect(1, 2, 14, 2, '#e0b078').rect(1, 13, 14, 1, '#8a5638').rect(4, 4, 1, 9, '#a87040').rect(11, 4, 1, 9, '#a87040').rect(6, 7, 4, 3, PAPER); });
export const globe = (): Px => make(16, 22, (p) => { p.ellipse(8, 7, 6, 6, '#6ab4e0').rect(4, 4, 5, 4, '#8cc870').rect(9, 8, 3, 3, '#8cc870').set(5, 3, '#ffffff').rect(7, 13, 2, 4, '#c89058').rect(4, 17, 8, 2, DARK_WOOD); });
export const roundTable = (): Px => make(52, 34, (p) => {
  p.ellipse(25.5, 14, 24, 11, '#a86c44').ellipse(25.5, 12, 24, 11, '#c88c58').ellipse(25.5, 12, 21, 9, '#d8a068').rect(21, 24, 10, 7, '#8a5638');
  p.rect(12, 7, 26, 11, '#f4e6c8').rect(12, 17, 26, 1, '#d8c098').rect(15, 9, 6, 5, '#a8d088').rect(24, 8, 9, 4, '#9ad0e8').dots('#e8604c', [18, 12], [27, 14], [33, 11]);
  for (let i = 0; i < 6; i++) p.set(19 + i * 2, 13 + (i % 2), '#a86c44');
  p.rect(6, 9, 3, 4, '#e8604c').rect(41, 10, 4, 3, BOOKS[1]!).rect(41, 9, 4, 1, PAPER);
});
export const chiefDesk = (): Px => make(38, 26, (p) => { table(p, 1, 9, 36, 8, '#a85c48'); p.rect(1, 17, 36, 4, '#8a4840').rect(15, 18, 8, 2, '#ffd36b').rect(14, 10, 9, 5, PAPER).rect(15, 11, 6, 1, '#a89a94').rect(15, 13, 5, 1, '#a89a94').ellipse(6, 8, 3, 2, '#ffd36b').rect(5, 4, 2, 2, '#e0a83c').rect(31, 3, 1, 6, '#f4e6c8').rect(30, 8, 3, 3, '#4a80cc'); });
export const coffee = (): Px => make(18, 26, (p) => { p.rect(1, 10, 16, 14, '#b07850').rect(1, 10, 16, 2, '#d8a070').round(3, 1, 11, 10, '#d8584c').rect(5, 3, 7, 3, '#f8e0c0').rect(6, 8, 4, 2, '#4a3040').rect(12, 7, 3, 3, PAPER).dots('#7ce0a8', [5, 7]); });
export const armchair = (c: Color): Px => make(22, 20, (p) => { p.round(2, 1, 18, 12, c).rect(5, 8, 12, 6, light(c)).round(1, 7, 5, 10, c).round(16, 7, 5, 10, c).rect(2, 17, 3, 2, DARK_WOOD).rect(17, 17, 3, 2, DARK_WOOD).rect(5, 2, 12, 1, light(c)); });

// ── Outdoors ─────────────────────────────────────────────────────────────

export function tree(n: number): Px {
  const r = rng(n * 13 + 1);
  const kinds = [['#5ea653', '#4a8e4c', '#7cc063'], ['#6db35a', '#549a50', '#92cf6c'], ['#4f9a5e', '#3f8054', '#6eb872'], ['#e8a24c', '#cc7c3c', '#f8c870'], ['#ec9aac', '#d07890', '#fcc4cc']];
  const [mid, low, high] = kinds[n % 7 === 5 ? 3 : n % 7 === 6 ? 4 : n % 3]! as [Color, Color, Color];
  if (n % 5 === 4) {
    // A fir.
    return make(30, 46, (p) => {
      p.rect(13, 38, 4, 7, '#7a4c38');
      for (let i = 0; i < 4; i++) { const y = 4 + i * 9; for (let j = 0; j < 12; j++) p.rect(15 - Math.floor((j + i * 2) * 0.75) - 1, y + j, Math.floor((j + i * 2) * 1.5) + 2, 1, j > 9 ? '#2f6c50' : j < 3 ? '#5aa878' : '#418a62'); }
    });
  }
  return make(38, 46, (p) => {
    p.rect(16, 32, 6, 12, '#8a5a40').rect(16, 32, 2, 12, '#a87050').rect(14, 43, 10, 1, '#7a4c38');
    const blobs: [number, number, number][] = [[12, 22, 10], [26, 22, 10], [19, 14, 12], [19, 26, 11], [9, 16, 7], [29, 15, 7]];
    for (const [x, y, s] of blobs) p.ellipse(x, y + 2, s, s * 0.85, low);
    for (const [x, y, s] of blobs) p.ellipse(x, y, s - 1, s * 0.85 - 1, mid);
    for (const [x, y, s] of [[15, 9, 6], [9, 15, 4], [27, 14, 4]] as const) p.ellipse(x, y, s, s * 0.7, high);
    for (let i = 0; i < 26; i++) { const x = 4 + Math.floor(r() * 30); const y = 5 + Math.floor(r() * 26); if (p.get(x, y) && p.get(x + 1, y)) p.rect(x, y, 2, 1, r() < 0.5 ? low : high); }
    if (n % 3 === 1) for (const [x, y] of [[10, 20], [24, 12], [28, 24], [17, 27]] as const) p.rect(x, y, 2, 2, '#e8504c').set(x, y, '#ff9a80');
  });
}

export const bush = (n: number): Px => make(22, 17, (p) => { p.ellipse(7, 10, 6, 5, '#4c9454').ellipse(14, 10, 7, 6, '#5aa85a').ellipse(12, 7, 5, 3, '#7cc468'); if (n % 2) for (const [x, y] of [[6, 8], [12, 6], [16, 10], [9, 12]] as const) p.rect(x, y, 2, 2, n % 4 === 1 ? '#fff0f4' : '#ff9ab0'); });

export const flowers = (n: number): Px => { const r: Rng = rng(n * 7 + 2); return make(18, 12, (p) => { for (let i = 0; i < 6; i++) { const x = 1 + i * 3; const y = 2 + Math.floor(r() * 5); p.rect(x, y + 2, 1, 7 - y + 2, '#5aa04c'); const c = ['#ff8a9c', '#ffd36b', '#ffffff', '#b890e8', '#ff9a5c'][Math.floor(r() * 5)]!; p.rect(x - 1, y, 3, 2, c).set(x, y + 1, '#f8b040'); } }, null); };

export const lampPost = (): Px => make(14, 40, (p) => { p.rect(6, 12, 2, 25, '#4c4460').rect(4, 36, 6, 2, '#4c4460').round(3, 2, 8, 10, '#ffe9a0').rect(4, 4, 3, 5, '#fffbe0').rect(3, 1, 8, 2, '#4c4460').rect(5, 0, 4, 1, '#4c4460').rect(4, 11, 6, 2, '#4c4460'); });
export const bench = (): Px => make(36, 18, (p) => { p.rect(2, 2, 32, 3, '#c88c58').rect(2, 2, 32, 1, '#e0ac78').rect(2, 6, 32, 2, '#b87a4a').rect(1, 9, 34, 4, '#d09a64').rect(1, 9, 34, 1, '#ecbc88').rect(4, 13, 3, 4, '#5a4a58').rect(29, 13, 3, 4, '#5a4a58'); });
export const noticeboard = (): Px => make(32, 34, (p) => { p.rect(4, 8, 3, 24, DARK_WOOD).rect(25, 8, 3, 24, DARK_WOOD).rect(2, 6, 28, 17, WOOD).rect(4, 8, 24, 13, '#e0b880').rect(0, 2, 32, 4, '#c05050').rect(0, 2, 32, 1, '#e07c70').rect(6, 10, 6, 7, PAPER).rect(14, 9, 7, 5, '#ffe08a').rect(15, 15, 5, 4, '#a8d8f0').rect(23, 10, 4, 6, PAPER).dots('#e8504c', [8, 9], [17, 8], [25, 9]); });
export const mailbox = (): Px => make(16, 28, (p) => { p.rect(6, 14, 4, 12, DARK_WOOD).round(1, 3, 14, 12, '#e05848').rect(3, 7, 10, 2, '#7a2c34').rect(2, 4, 11, 1, '#f49080').rect(13, 1, 2, 6, '#ffd36b'); });
export const signpost = (): Px => make(24, 32, (p) => { p.rect(11, 4, 3, 26, DARK_WOOD).rect(3, 5, 17, 6, '#e0b070').set(20, 7, '#e0b070').rect(5, 13, 17, 6, '#d09a5c').rect(6, 7, 10, 1, DARK_WOOD).rect(8, 15, 10, 1, DARK_WOOD); });
export const barrel = (): Px => make(14, 18, (p) => { p.round(1, 1, 12, 16, '#b87a4a').rect(1, 4, 12, 1, '#6a5a68').rect(1, 12, 12, 1, '#6a5a68').rect(3, 2, 2, 13, '#d09a64').ellipse(6.5, 2, 5, 1.5, '#8a5638'); });
export const picnic = (): Px => make(42, 26, (p) => { for (let y = 1; y < 25; y++) for (let x = 1; x < 41; x++) p.set(x, y, ((x >> 2) + (y >> 2)) % 2 ? '#f8f0e4' : '#ee8a80'); p.rect(15, 6, 9, 6, '#c89058').rect(15, 6, 9, 1, '#e0b078').rect(17, 3, 5, 1, DARK_WOOD).rect(28, 13, 4, 3, '#ffd36b').rect(8, 15, 5, 3, PAPER).rect(9, 15, 3, 2, '#d8584c'); }, '#a85c54');

export const postOffice = (): Px => make(70, 64, (p) => {
  p.rect(5, 24, 60, 38, '#f4dcb0').rect(5, 24, 60, 4, shade('#f4dcb0')).rect(5, 58, 60, 4, '#c89868');
  for (let x = 5; x < 65; x += 8) p.rect(x, 28, 1, 30, '#e4c898');
  for (let y = 0; y < 22; y++) p.rect(Math.max(0, 6 - Math.floor(y / 3)), y + 4, 58 + Math.min(12, Math.floor(y / 3) * 2), 1, y % 6 === 5 ? '#c88a20' : y % 6 < 1 ? '#ffd880' : '#f2b83c');
  p.rect(13, 34, 26, 17, '#6a4a48').rect(15, 36, 22, 13, '#ffe9b0').rect(15, 42, 22, 1, '#d8a868').rect(11, 51, 30, 4, WOOD).rect(11, 51, 30, 1, light(WOOD));
  p.rect(17, 38, 5, 4, PAPER).rect(24, 37, 4, 5, '#c8503c').rect(30, 38, 5, 4, PAPER).rect(18, 45, 4, 4, '#d0a060').rect(27, 44, 7, 5, '#d0a060');
  p.rect(47, 34, 13, 28, '#a8583c').rect(49, 36, 9, 10, '#ffe9b0').set(57, 50, '#ffd36b');
  p.round(24, 9, 22, 12, PAPER); for (let i = 0; i < 10; i++) p.set(25 + i, 10 + Math.floor(i * 0.8), '#c8503c').set(44 - i, 10 + Math.floor(i * 0.8), '#c8503c');
});

export const cart = (): Px => make(44, 46, (p) => {
  p.rect(4, 24, 36, 14, '#5aa08c').rect(4, 24, 36, 2, '#8cc8b4').rect(4, 36, 36, 2, '#3c7868').rect(6, 12, 2, 12, DARK_WOOD).rect(36, 12, 2, 12, DARK_WOOD);
  for (let i = 0; i < 10; i++) p.rect(2 + i * 4, 3, 4, 10, i % 2 ? '#fff6e6' : '#ee7a64').rect(2 + i * 4, 13, 4, 2, i % 2 ? '#e8d8c4' : '#cc5c50');
  p.rect(2, 3, 40, 1, '#ffffff').rect(12, 15, 9, 9, '#d8584c').rect(14, 17, 5, 3, '#f8e0c0').rect(25, 20, 3, 4, PAPER).rect(30, 20, 3, 4, PAPER).rect(16, 28, 12, 6, '#fff3dc').rect(20, 29, 4, 3, '#8a5638').set(24, 30, '#8a5638');
  p.ellipse(11, 40, 4, 4, '#5a4a58').ellipse(11, 40, 1.5, 1.5, '#c8b8b0').ellipse(33, 40, 4, 4, '#5a4a58').ellipse(33, 40, 1.5, 1.5, '#c8b8b0');
});

/** The old lantern tree in the middle of the courtyard. */
export const lanternTree = (): Px => make(96, 100, (p) => {
  p.rect(41, 62, 14, 34, '#8a5a40').rect(41, 62, 4, 34, '#a87050').rect(36, 92, 24, 4, '#7a4c38').rect(33, 95, 6, 2, '#7a4c38').rect(57, 95, 6, 2, '#7a4c38').rect(33, 58, 10, 5, '#8a5a40').rect(53, 56, 11, 5, '#8a5a40').ellipse(48, 78, 3, 4, '#5a3440');
  const blobs: [number, number, number][] = [[24, 42, 20], [72, 42, 20], [48, 26, 25], [48, 50, 24], [18, 32, 14], [78, 31, 14], [35, 18, 14], [62, 17, 14]];
  for (const [x, y, s] of blobs) p.ellipse(x, y + 3, s, s * 0.8, '#437f4c');
  for (const [x, y, s] of blobs) p.ellipse(x, y, s - 1, s * 0.8 - 1, '#5ea653');
  for (const [x, y, s] of [[36, 14, 11], [18, 28, 8], [70, 26, 9], [52, 32, 9]] as const) p.ellipse(x, y, s, s * 0.6, '#7cc063');
  const r = rng(5);
  for (let i = 0; i < 130; i++) { const x = 4 + Math.floor(r() * 88); const y = 6 + Math.floor(r() * 58); if (p.get(x, y) && p.get(x + 2, y)) p.rect(x, y, 3, 1, r() < 0.5 ? '#4a8e4c' : '#92cf6c'); }
  for (const [x, y, c] of LANTERNS) p.rect(x + 2, y - 5, 1, 5, '#5a3440').round(x, y, 6, 7, c).rect(x + 1, y + 1, 2, 3, '#fff8d8').rect(x + 1, y - 1, 4, 1, '#5a3440').rect(x + 1, y + 7, 4, 1, '#5a3440');
});
export const LANTERNS: [number, number, Color][] = [[12, 48, '#ffb84c'], [28, 60, '#ff8a6c'], [66, 60, '#ffd36b'], [82, 48, '#ff9ab0'], [47, 44, '#ffd36b'], [20, 28, '#ff8a6c'], [72, 32, '#ffb84c']];

export const cat = (f: 0 | 1 | 2): Px => make(20, 15, (p) => {
  const c = '#f0a050'; const d = '#cc7838';
  if (f === 2) { // walking
    p.rect(3, 6, 10, 5, c).rect(4, 11, 2, 2, c).rect(10, 11, 2, 2, c).round(11, 3, 7, 7, c).set(12, 2, c).set(16, 2, c).rect(1, 2, 2, 6, c).dots(INK, [14, 6], [17, 6]).rect(5, 6, 1, 3, d).rect(8, 6, 1, 3, d);
    return;
  }
  p.ellipse(9, 9, 7, 3.6, c).round(11, 4 + f, 7, 7, c).set(12, 3 + f, c).set(16, 3 + f, c).rect(13, 8 + f, 1, 1, INK).rect(16, 8 + f, 1, 1, INK).rect(5, 7, 1, 3, d).rect(8, 6, 1, 3, d).rect(2, 11, 7, 2, d);
});
export const duck = (): Px => make(13, 11, (p) => { p.ellipse(5, 7, 4, 2.6, '#fff8ec').round(7, 1, 4, 5, '#fff8ec').set(9, 3, INK).rect(11, 4, 1, 1, '#f0a03c').rect(3, 6, 3, 1, '#e4d8c8'); });

// ── Small signs above heads ──────────────────────────────────────────────

export type Icon = 'check' | 'warn' | 'clock' | 'dots' | 'envelope' | 'stamp' | 'zzz' | 'retry' | 'hand' | 'spark';
export const icon = (kind: Icon): Px => {
  const bubble = (p: Px, c: Color) => p.round(1, 1, 11, 10, c).rect(5, 11, 3, 1, c).set(6, 12, c);
  switch (kind) {
    case 'check': return make(13, 14, (p) => { bubble(p, '#e8fbe0'); p.dots('#3f9a4c', [3, 5], [4, 6], [5, 7], [6, 6], [7, 5], [8, 4], [9, 3], [3, 6], [4, 7], [5, 8], [6, 7], [7, 6], [8, 5], [9, 4]); });
    case 'warn': return make(13, 14, (p) => { bubble(p, '#fff0d8'); p.rect(5, 3, 2, 4, '#e07030').rect(5, 8, 2, 2, '#e07030'); });
    case 'clock': return make(13, 14, (p) => { bubble(p, '#eef0fa'); p.ellipse(6, 6, 3.5, 3.5, '#7a88b8').ellipse(6, 6, 2.5, 2.5, '#ffffff').rect(6, 4, 1, 3, INK).rect(6, 6, 2, 1, INK); });
    case 'dots': return make(13, 14, (p) => { bubble(p, '#ffffff'); p.rect(3, 5, 1, 2, INK).rect(6, 5, 1, 2, INK).rect(9, 5, 1, 2, INK); });
    case 'retry': return make(13, 14, (p) => { bubble(p, '#fff0d8'); p.rect(4, 3, 5, 1, '#d08030').rect(3, 4, 1, 4, '#d08030').rect(4, 8, 5, 1, '#d08030').rect(9, 6, 1, 2, '#d08030').dots('#d08030', [9, 4], [8, 4], [9, 2], [10, 4]); });
    case 'hand': return make(13, 14, (p) => { bubble(p, '#ffe9a0'); p.rect(4, 5, 5, 4, '#a8602c').rect(4, 3, 1, 3, '#a8602c').rect(6, 2, 1, 4, '#a8602c').rect(8, 3, 1, 3, '#a8602c'); });
    case 'stamp': return make(13, 14, (p) => { bubble(p, '#ffe4e0'); p.dots('#d8483c', [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8], [8, 3], [7, 4], [6, 5], [5, 6], [4, 7], [3, 8], [4, 3], [9, 8], [7, 3], [3, 7]); });
    case 'envelope': return make(13, 10, (p) => { p.rect(1, 1, 11, 7, '#fffaf0'); for (let i = 0; i < 6; i++) p.set(1 + i, 1 + Math.floor(i * 0.8), '#d8584c').set(11 - i, 1 + Math.floor(i * 0.8), '#d8584c'); });
    case 'zzz': return make(12, 12, (p) => { p.rect(1, 7, 4, 1, '#ffffff').dots('#ffffff', [3, 8], [2, 9]).rect(1, 10, 4, 1, '#ffffff').rect(6, 1, 5, 1, '#ffffff').dots('#ffffff', [9, 2], [8, 3], [7, 4]).rect(6, 5, 5, 1, '#ffffff'); }, '#7a88b8');
    case 'spark': return make(9, 9, (p) => { p.rect(4, 1, 1, 7, '#fff3b0').rect(1, 4, 7, 1, '#fff3b0').rect(3, 3, 3, 3, '#ffffff'); }, null);
  }
};
/** A small companion that shows what does the work of an agent. Own drawings, no logos of the tools. */
export type Charm = 'claude' | 'codex' | 'pi' | 'opencode' | 'model' | 'gear';
export const CHARMS: Record<Charm, Px> = {
  // A round orange helper with two feelers.
  claude: make(11, 11, (p) => { p.dots('#c8622c', [3, 1], [7, 1]).round(2, 2, 7, 7, '#ee8a4c').rect(3, 3, 3, 1, '#ffc090').rect(3, 5, 1, 2, INK).rect(7, 5, 1, 2, INK).set(5, 7, '#a8482c'); }),
  // A badge on a ribbon.
  codex: make(11, 11, (p) => { p.rect(4, 1, 3, 3, '#e8f4ec').round(2, 3, 7, 6, '#54b89a').rect(3, 4, 3, 1, '#a8ecd0').dots('#ffffff', [4, 6], [5, 7], [6, 6], [7, 5]); }),
  // A purple spool of thread.
  pi: make(11, 11, (p) => { p.rect(2, 1, 7, 2, '#cdb4f4').rect(3, 3, 5, 4, '#a884e0').rect(3, 4, 5, 1, '#8a64c8').rect(2, 7, 7, 2, '#cdb4f4').set(8, 5, '#cdb4f4').set(9, 6, '#cdb4f4'); }),
  // A blue box with an open lid.
  opencode: make(11, 11, (p) => { p.rect(1, 5, 9, 4, '#5a9ae0').rect(1, 5, 9, 1, '#a8d0f8').rect(2, 2, 7, 1, '#a8d0f8').rect(1, 3, 2, 1, '#5a9ae0').rect(8, 3, 2, 1, '#5a9ae0').rect(4, 7, 3, 1, '#ffffff'); }),
  // A tiny terminal: the model of HIVE.
  model: make(11, 11, (p) => { p.round(1, 1, 9, 7, '#e8dcd0').rect(2, 2, 7, 5, '#274858').dots('#8ce0c0', [3, 3], [4, 4], [3, 5]).rect(5, 5, 2, 1, '#8ce0c0').rect(4, 8, 3, 1, '#c8b8b0'); }),
  gear: make(11, 11, (p) => { p.rect(4, 1, 3, 9, '#b8bccc').rect(1, 4, 9, 3, '#b8bccc').rect(2, 2, 7, 7, '#b8bccc').rect(3, 3, 3, 1, '#e8ecf4').rect(4, 4, 3, 3, '#5a5470'); }),
};
export const charmOf = (t: { executor: string; harness?: { id: 'claude' | 'codex' | 'pi' | 'opencode' } }): Charm | null => t.harness?.id ?? (t.executor === 'model' ? 'model' : t.executor === 'tool' || t.executor === 'command' ? 'gear' : null);
export const blend = mix;
