/** A small pixel canvas. It has no browser dependency, so the same art renders in the app, in tests and in scripts. */
export type Color = string;

const cache = new Map<Color, number>();
/** "#rrggbb" or "#rrggbbaa" as a little-endian RGBA number. */
export function rgba(c: Color): number {
  let v = cache.get(c);
  if (v === undefined) {
    const n = parseInt(c.slice(1, 7), 16);
    const a = c.length > 7 ? parseInt(c.slice(7, 9), 16) : 255;
    v = ((a << 24) | ((n & 0xff) << 16) | (n & 0xff00) | (n >> 16)) >>> 0;
    cache.set(c, v);
  }
  return v;
}

export function mix(a: Color, b: Color, t: number): Color {
  const p = (c: Color, i: number) => parseInt(c.slice(i, i + 2), 16);
  return `#${[1, 3, 5].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t).toString(16).padStart(2, '0')).join('')}`;
}
/** Shadows lean to plum and lights to honey, which keeps the whole world warm. */
export const shade = (c: Color, t = 0.28): Color => mix(c, '#3b1f3f', t);
export const light = (c: Color, t = 0.28): Color => mix(c, '#fff0c4', t);

export class Px {
  readonly w: number;
  readonly h: number;
  readonly data: Uint32Array;
  constructor(w: number, h: number) { this.w = w; this.h = h; this.data = new Uint32Array(w * h); }

  set(x: number, y: number, c: Color): this {
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.data[y * this.w + x] = rgba(c);
    return this;
  }
  get(x: number, y: number): number { return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.data[y * this.w + x]! : 0; }
  rect(x: number, y: number, w: number, h: number, c: Color): this {
    const v = rgba(c);
    for (let j = Math.max(0, y); j < Math.min(this.h, y + h); j++) for (let i = Math.max(0, x); i < Math.min(this.w, x + w); i++) this.data[j * this.w + i] = v;
    return this;
  }
  /** A filled box with its corners left out. */
  round(x: number, y: number, w: number, h: number, c: Color): this { return this.rect(x + 1, y, w - 2, h, c).rect(x, y + 1, w, h - 2, c); }
  dots(c: Color, ...points: [number, number][]): this { for (const [x, y] of points) this.set(x, y, c); return this; }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: Color): this {
    for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) this.set(x, y, c);
    return this;
  }
  /** Draws rows of characters, each with its own colour. A space or dot is empty. */
  art(x: number, y: number, rows: string[], colors: Record<string, Color>): this {
    rows.forEach((row, j) => [...row].forEach((ch, i) => { const c = colors[ch]; if (c) this.set(x + i, y + j, c); }));
    return this;
  }
  blit(src: Px, dx: number, dy: number, flip = false): this {
    for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) {
      const v = src.data[y * src.w + (flip ? src.w - 1 - x : x)]!;
      if (v >>> 24 === 0) continue;
      const tx = dx + x; const ty = dy + y;
      if (tx < 0 || ty < 0 || tx >= this.w || ty >= this.h) continue;
      const i = ty * this.w + tx;
      this.data[i] = v >>> 24 === 255 ? v : over(v, this.data[i]!);
    }
    return this;
  }
  /** Adds a one-pixel line around everything drawn so far. */
  outline(c: Color): this {
    const before = this.data.slice();
    const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < this.w && y < this.h && before[y * this.w + x]! >>> 24 === 255;
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      if (before[y * this.w + x] === 0 && (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1))) this.set(x, y, c);
    }
    return this;
  }
  clear(): this { this.data.fill(0); return this; }
}

function over(s: number, d: number): number {
  const a = (s >>> 24) / 255;
  const ch = (shift: number) => Math.round(((s >>> shift) & 255) * a + ((d >>> shift) & 255) * (1 - a));
  return ((Math.max(d >>> 24, s >>> 24) << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)) >>> 0;
}
