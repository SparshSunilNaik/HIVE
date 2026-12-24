import { build, context, type BuildOptions } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const web = join(root, 'web');
const out = join(web, 'dist');
const fonts = join(root, 'node_modules/@fontsource-variable');

const options: BuildOptions = {
  entryPoints: { app: join(web, 'main.tsx'), style: join(web, 'style.css') }, outdir: out, bundle: true, format: 'esm', target: 'es2022',
  jsx: 'automatic', jsxImportSource: 'preact', minify: true, sourcemap: false, legalComments: 'none', external: ['*.woff2'], logLevel: 'warning',
};

function assets(): void {
  mkdirSync(out, { recursive: true });
  copyFileSync(join(web, 'index.html'), join(out, 'index.html'));
  copyFileSync(join(web, 'icon.svg'), join(out, 'icon.svg'));
  for (const [from, to] of [['pixelify-sans/files/pixelify-sans-latin-wght-normal.woff2', 'pixelify.woff2'], ['atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2', 'atkinson.woff2'], ['pixelify-sans/LICENSE', 'pixelify-license.txt'], ['atkinson-hyperlegible-next/LICENSE', 'atkinson-license.txt']] as const) copyFileSync(join(fonts, from), join(out, to));
}

export async function buildWeb(): Promise<void> { assets(); await build(options); }
export async function watchWeb(): Promise<void> { assets(); const c = await context(options); await c.watch(); }

if (process.argv[1] === fileURLToPath(import.meta.url)) await buildWeb();
