import { copyFile, mkdir, rm } from 'node:fs/promises'
import { build } from 'esbuild'

const outdir = 'dist'
await rm(`${outdir}/renderer`, { recursive: true, force: true })
await mkdir(`${outdir}/renderer`, { recursive: true })

await Promise.all([
  build({
    bundle: true,
    entryPoints: ['src/main/main.ts'],
    outfile: `${outdir}/main.cjs`,
    platform: 'node',
    format: 'cjs',
    external: ['electron', 'electron-updater'],
  }),
  build({
    bundle: true,
    entryPoints: ['src/preload/preload.ts'],
    outfile: `${outdir}/preload.cjs`,
    platform: 'browser',
    format: 'cjs',
    external: ['electron'],
  }),
  build({
    bundle: true,
    entryPoints: ['src/renderer/renderer.ts'],
    outfile: `${outdir}/renderer/renderer.js`,
    platform: 'browser',
    format: 'esm',
  }),
  ...['index.html', 'style.css'].map((name) =>
    copyFile(`src/renderer/${name}`, `${outdir}/renderer/${name}`),
  ),
])
