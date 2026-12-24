import { build, context, type BuildOptions } from 'esbuild';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const web = join(root, 'web');
const out = join(web, 'dist');
const fonts = join(root, 'node_modules');

const options: BuildOptions = {
  entryPoints: { app: join(web, 'main.tsx'), style: join(web, 'style.css') }, outdir: out, bundle: true, format: 'esm', target: 'es2022',
  jsx: 'automatic', jsxImportSource: 'preact', minify: true, sourcemap: false, legalComments: 'none', external: ['*.woff2'], logLevel: 'warning',
};

function assets(): void {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  copyFileSync(join(web, 'index.html'), join(out, 'index.html'));
  copyFileSync(join(web, 'icon.svg'), join(out, 'icon.svg'));
  copyFileSync(join(web, '../LICENSE'), join(out, 'license.txt'));
  for (const [from, to] of [['@fontsource/jersey-15/files/jersey-15-latin-400-normal.woff2', 'jersey.woff2'], ['@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2', 'atkinson.woff2'], ['@fontsource/jersey-15/LICENSE', 'jersey-license.txt'], ['@fontsource-variable/atkinson-hyperlegible-next/LICENSE', 'atkinson-license.txt'], ['preact/LICENSE', 'preact-license.txt']] as const) copyFileSync(join(fonts, from), join(out, to));
}

export async function buildWeb(): Promise<void> { assets(); await build(options); }
export async function watchWeb(): Promise<void> { assets(); const c = await context(options); await c.watch(); }

if (process.argv[1] === fileURLToPath(import.meta.url)) await buildWeb();
