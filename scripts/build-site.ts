// Builds the public website into site/dist. Usage: node scripts/build-site.ts [--serve [port]]
// All pictures of the village are drawn here from the code of the app. Every address is relative, so the page works below any path.
import { build } from 'esbuild';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { hash32 } from '../src/shared/random.ts';
import { ROLES } from '../src/shared/roles.ts';
import { HARNESS_IDS, type RoleId } from '../src/shared/contracts.ts';
import { CELL_H, CELL_W, FEET, drawPerson, lookOf, type Frame } from '../web/colony/people.ts';
import { CHARMS, bench, bush, computerDesk, lampPost, lanternTree } from '../web/colony/props.ts';
import { Px } from '../web/colony/px.ts';
import { CAMPUS, TILE, buildWorld } from '../web/colony/world.ts';
import { VERSION } from '../src/shared/contracts.ts';
import { repository, tested } from '../site/data.ts';
import { page } from '../site/page.ts';
import { toPng } from './png.ts';

const root = resolve(import.meta.dirname, '..');
const site = join(root, 'site');
const out = join(site, 'dist');

function crop(from: Px, x: number, y: number, w: number, h: number): Px {
  const p = new Px(w, h);
  for (let j = 0; j < h; j++) p.data.set(from.data.subarray((y + j) * from.w + x, (y + j) * from.w + x + w), j * w);
  return p;
}

/** A repeated strip with uneven blades of grass, or uneven sand. Used as a mask, so its colour does not matter. */
function edge(seed: number, high: number): Px {
  const p = new Px(96, 12);
  for (let x = 0; x < 96; x += 2) p.rect(x, 12 - 3 - (hash32(`${seed}:${x}`) % high), 2, 12, '#000000');
  return p;
}

export async function buildSite(): Promise<void> {
  mkdirSync(out, { recursive: true });
  const png = (name: string, p: Px, scale = 1) => writeFileSync(join(out, `${name}.png`), toPng(p, scale));
  const festival = JSON.parse(readFileSync(join(site, 'festival.json'), 'utf8'));
  const people: { name: string; role: RoleId; seed: number }[] = festival.agents;
  const draw = (a: { role: RoleId; seed: number }, f: Frame) => drawPerson(lookOf(a.seed, a.role, null), f);

  for (const name of ['Pip', 'Mochi', 'Bean', 'Clover', 'Biscuit']) { const a = people.find((v) => v.name === name)!; for (const f of ['down', 'read1', 'cheer2'] as const) png(name.toLowerCase() + { down: '', read1: '-read', cheer2: '-cheer' }[f], draw(a, f)); }
  for (const h of HARNESS_IDS) png(`charm-${h}`, CHARMS[h]);

  // The village as a picture, for browsers without scripts and for the moment before they run.
  const w = buildWorld();
  const scene = new Px(w.ground.w, w.ground.h).blit(w.ground, 0, 0);
  const used = new Map<string, number>(); let spot = 0;
  const standing = people.map((a) => { const d = ROLES[a.role].department; const n = used.get(d) ?? 0; used.set(d, n + 1); const at = w.posts[d][n] ?? w.spots[spot++]!; return { sprite: draw(a, (at as { sit?: boolean }).sit ? 'sit' : 'down'), x: Math.round(at.x - CELL_W / 2), y: Math.round(at.y - FEET), base: at.y }; });
  for (const p of [...w.props, ...standing].sort((a, b) => a.base - b.base)) scene.blit(p.sprite, p.x, p.y);
  const campus = { x: CAMPUS.x * TILE, y: CAMPUS.y * TILE, w: CAMPUS.w * TILE, h: CAMPUS.h * TILE };
  png('village', crop(scene, campus.x - 240, campus.y - 64, campus.w + 480, campus.h + 128));
  for (const id of ['hall', 'library', 'workshop', 'archive'] as const) { const b = w.buildings.find((v) => v.id === id)!; const width = 176; png(id, crop(scene, Math.round((b.left + b.right) / 2 - width / 2), b.top - 12, width, b.bottom - b.top + 26)); }

  const crowd = new Px(16 * 17, 4 * 27);
  Array.from({ length: 48 }, (_, i) => crowd.blit(draw(people[i]!, i % 11 === 4 ? 'blink' : 'down'), (i % 16) * 17 - 3, Math.floor(i / 16) * 36 - 1));
  png('folk-48', crowd);
  const desks = new Px(3 * 38, 2 * 52);
  for (let i = 0; i < 6; i++) { const x = (i % 3) * 38; const y = Math.floor(i / 3) * 52; desks.blit(computerDesk(i), x + 4, y).blit(draw(people.filter((a) => a.role !== 'courier')[i * 5]!, 'type1'), x + 8, y + 23); }
  png('folk-6', desks);
  png('folk-1', CHARMS.model);
  png('edge', edge(1, 7), 4);

  // The evening at the end of the page.
  const garden = new Px(360, 104);
  const stand = (p: Px, x: number) => garden.blit(p, x, 104 - p.h);
  stand(bush(1), 4); stand(lampPost(), 34); stand(bench(), 58); stand(lanternTree(), 150); stand(lampPost(), 262); stand(bush(2), 330);
  ['Pip', 'Clover'].forEach((n, i) => garden.blit(draw(people.find((a) => a.name === n)!, 'sit'), 60 + i * 15, 104 - CELL_H - 3));
  garden.blit(draw(people.find((a) => a.name === 'Mochi')!, 'read1'), 112, 104 - CELL_H).blit(draw(people.find((a) => a.name === 'Bean')!, 'side1'), 282, 104 - CELL_H).blit(draw(people.find((a) => a.name === 'Biscuit')!, 'cheer1'), 236, 104 - CELL_H);
  png('garden', garden);

  const fonts = join(root, 'node_modules');
  for (const [from, to] of [['@fontsource/jersey-15/files/jersey-15-latin-400-normal.woff2', 'jersey.woff2'], ['@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2', 'atkinson.woff2'], ['@fontsource/jersey-15/LICENSE', 'jersey-license.txt'], ['@fontsource-variable/atkinson-hyperlegible-next/LICENSE', 'atkinson-license.txt'], ['preact/LICENSE', 'preact-license.txt']] as const) copyFileSync(join(fonts, from), join(out, to));
  copyFileSync(join(root, 'web/icon.svg'), join(out, 'icon.svg'));
  copyFileSync(join(root, 'LICENSE'), join(out, 'license.txt'));
  // The same pictures as in the documents. Take them again with scripts/screenshots.ts.
  for (const [from, to] of [['06c-review', 'shot-review'], ['04-agent-inspector', 'shot-agent'], ['08-result', 'shot-result'], ['social', 'social']] as const) if (existsSync(join(root, `docs/images/${from}.jpg`))) copyFileSync(join(root, `docs/images/${from}.jpg`), join(out, `${to}.jpg`));
  writeFileSync(join(out, '.nojekyll'), '');
  writeFileSync(join(out, 'index.html'), page({ version: VERSION, repository, tested, festival, results: JSON.parse(readFileSync(join(site, 'results.json'), 'utf8')) }));
  await build({ entryPoints: { site: join(site, 'main.tsx') }, outdir: out, bundle: true, format: 'esm', target: 'es2022', jsx: 'automatic', jsxImportSource: 'preact', minify: true, legalComments: 'none', logLevel: 'warning' });
  await build({ entryPoints: { site: join(site, 'site.css') }, outdir: out, bundle: true, minify: true, external: ['*.woff2', '*.png'], logLevel: 'warning' });
}

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
/** Serves the result below /HIVE/, exactly as GitHub Pages would. Only for this computer. */
export function serveSite(port: number): Promise<() => Promise<void>> {
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (path === '/' || path === '/HIVE') { res.writeHead(302, { location: '/HIVE/' }).end(); return; }
    const name = path === '/HIVE/' ? 'index.html' : path.startsWith('/HIVE/') ? path.slice(6) : '';
    if (!name || !readdirSync(out).includes(name)) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(name)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(readFileSync(join(out, name)));
  });
  return new Promise((done, fail) => { server.once('error', fail).listen(port, '127.0.0.1', () => done(() => new Promise((r) => { server.close(() => r()); server.closeAllConnections(); }))); });
}

if (import.meta.main) {
  await buildSite();
  const at = process.argv.indexOf('--serve');
  if (at < 0) console.log('The website is in site/dist.');
  else { const port = Number(process.argv[at + 1]) || 4484; await serveSite(port); console.log(`The website is at http://127.0.0.1:${port}/HIVE/. Press Ctrl+C to stop.`); }
}
