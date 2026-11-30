// Bundle budget guard. Run after `pnpm build`: `pnpm check:budgets` (add `--json` for the table).
//
// Pages are server-rendered, so this serves the build (`vite preview`, the same workerd runtime as
// production), fetches each page's real HTML, and measures what that HTML makes a browser fetch
// up front, compressed like a CDN serves it (gzip -9 and brotli 11). It exits 1 over any budget:
//   - initial JS per page: the module entry + modulepreloads + everything they import statically;
//   - route JS per page: the part of that which is not the app entry (the page's own chunks);
//   - CSS per page: the stylesheets it links;
//   - each lazy feature: its chunk plus what only it pulls in (Clerk loads only when keys are set).
// Budgets are gzip bytes, set a little above the last measurement so growth fails loudly. Lower
// them when the app shrinks. Raise one only with a reason in the pull request.
import type { ChildProcess } from 'node:child_process'
import { spawn } from 'node:child_process'
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { get } from 'node:http'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { arrayBuffer } from 'node:stream/consumers'
import { stripVTControlCharacters } from 'node:util'

import { budgetVerdicts } from './budget-verdict.ts'
import type { Compressed } from './bundle-graph.ts'
import { compressedSize, htmlAssets, kb, staticClosure, sumSizes } from './bundle-graph.ts'

// --- budgets (gzip bytes) --------------------------------------------------------------------
/**
 * Each page to check. React 19 + Router + Start client is ~105 KB gz of framework floor, and
 * 150 KB gz is the target for any page. Measured 2026-11-23: `/` 136.4 KB; `/notes` 143.9 KB and a
 * note's page 144.0 KB, of which about 8 KB is their own chunks. Route search and params parsers
 * are plain functions (Zod in the entry would cost every page about 10 KB); the note forms
 * (TanStack Form and classic Zod) and Sonner load lazily, after the page. Each route is its own
 * chunk: Start always runs the router's code splitter, so `route JS` is the page's own code.
 */
const PAGES: Record<string, { initialJs: number; routeJs: number; css: number }> = {
  '/': { initialJs: 145 * 1024, routeJs: 5 * 1024, css: 8 * 1024 },
  '/notes': { initialJs: 170 * 1024, routeJs: 30 * 1024, css: 8 * 1024 },
  '/notes/00000000-0000-4000-8000-000000000000': { initialJs: 170 * 1024, routeJs: 30 * 1024, css: 8 * 1024 },
}
/** Lazy chunks: one file-name pattern each (exactly one file must match) and a gzip budget. */
const LAZY: Record<string, { pattern: RegExp; budget: number }> = {
  clerk: { pattern: /^clerk-[\w-]+\.js$/, budget: 40 * 1024 },
  // Sonner, for the error toast: loaded after the notes pages, never with them.
  toaster: { pattern: /^toaster-[\w-]+\.js$/, budget: 12 * 1024 },
  // The note forms' shared code (TanStack Form and classic Zod), loaded after the notes pages.
  // Rolldown names a shared chunk after its first module, here `field-error.tsx`.
  noteForms: { pattern: /^field-error-[\w-]+\.js$/, budget: 42 * 1024 },
}
// ---------------------------------------------------------------------------------------------

const ASSETS = path.join(realpathSync('.'), 'dist', 'client', 'assets')
const PORT = Number(process.env.BUDGET_PORT ?? 4391)
const PREVIEW_HOST = '127.0.0.1'
const PREVIEW_START_TIMEOUT = 60_000
const PREVIEW_PROBE_TIMEOUT = 5_000
const PREVIEW_RETRY_DELAY = 500
const PAGE_TIMEOUT = 30_000
const REDIRECTS = new Set([301, 302, 303, 307, 308])
const json = process.argv.includes('--json')
const urlArg = process.argv.find((a) => a.startsWith('--url='))?.slice(6)

if (!existsSync(ASSETS)) {
  console.error('dist/client/assets not found. Run `pnpm build` first.')
  process.exit(1)
}
if (!lstatSync(ASSETS).isDirectory() || path.relative(ASSETS, realpathSync(ASSETS)) !== '') {
  throw new Error('dist/client/assets must be a real directory in this build.')
}

async function probePreview(origin: string, timeout: number) {
  const response = await fetch(origin, { redirect: 'manual', signal: AbortSignal.timeout(timeout) })
  // Readiness uses only the status. A discarded response body must not delay the probe.
  void response.body?.cancel().catch(() => undefined)
  return response.ok
}

async function assertPortFree(origin: string) {
  try {
    await probePreview(origin, PREVIEW_PROBE_TIMEOUT)
  } catch (error) {
    const cause: unknown = error instanceof Error ? error.cause : undefined
    const failures: unknown[] = cause instanceof AggregateError ? cause.errors : [cause]
    if (
      failures.length > 0 &&
      failures.every(
        (failure) => failure instanceof Error && 'code' in failure && failure.code === 'ECONNREFUSED',
      )
    )
      return
    throw new Error(`Could not confirm port ${PORT} is free. Set BUDGET_PORT to a free port.`, {
      cause: error,
    })
  }
  throw new Error(`Something already answers on port ${PORT}. Set BUDGET_PORT to a free port.`)
}

function stopPreview(server: ChildProcess) {
  if (process.platform === 'win32') server.kill()
  else if (server.pid !== undefined) {
    try {
      process.kill(-server.pid, 'SIGTERM')
    } catch (error) {
      // The whole preview process group may have exited already.
      if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error
    }
  }
}

function requestPreview(url: URL, signal: AbortSignal, accept: string) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    // Keep the localhost authority on the wire and connect to the address that Vite bound.
    const request = get(
      {
        hostname: PREVIEW_HOST,
        port: url.port,
        path: url.pathname + url.search,
        headers: { host: url.host, accept, 'accept-encoding': 'identity' },
        signal,
      },
      resolve,
    )
    request.once('error', reject)
  })
}

async function previewReady(url: URL, timeout: number) {
  const response = await requestPreview(url, AbortSignal.timeout(timeout), '*/*').catch(() => null)
  const status = response?.statusCode ?? 0
  response?.destroy()
  return status >= 200 && status < 300
}

type ReadPage = (
  url: string,
  options: { signal: AbortSignal; headers: { accept: string } },
) => Promise<Pick<Response, 'url' | 'ok' | 'status' | 'arrayBuffer'>>

async function readPreviewPage(origin: string, target: string, options: Parameters<ReadPage>[1]) {
  let url = new URL(target)
  // Preserve fetch's redirect handling while pinning every request to the preview origin.
  for (let redirects = 0; redirects <= 20; redirects++) {
    const response =
      url.origin === origin
        ? await requestPreview(url, options.signal, options.headers.accept)
        : await fetch(url, { ...options, redirect: 'manual' })
    const local = !(response instanceof Response)
    const status = local ? (response.statusCode ?? 0) : response.status
    const location = local ? response.headers.location : response.headers.get('location')
    if (!location || !REDIRECTS.has(status)) {
      return {
        url: url.href,
        ok: status >= 200 && status < 300,
        status,
        arrayBuffer: () => (local ? arrayBuffer(response) : response.arrayBuffer()),
      }
    }
    if (local) response.destroy()
    else void response.body?.cancel().catch(() => undefined)
    url = new URL(location, url)
  }
  throw new Error(`${target}: too many redirects while fetching the served HTML.`)
}

/** Serve the build unless a running server was given with --url=. */
async function withServer<T>(run: (origin: string, readPage: ReadPage) => Promise<T>): Promise<T> {
  if (urlArg) return run(urlArg.replace(/\/$/, ''), fetch)
  const url = new URL(`http://localhost:${PORT}`)
  const origin = url.origin
  await assertPortFree(origin)
  const server = spawn(
    'pnpm',
    [
      'exec',
      'vite',
      'preview',
      '--host',
      PREVIEW_HOST,
      '--port',
      String(PORT),
      '--strictPort',
      '--logLevel',
      'info',
    ],
    {
      stdio: ['ignore', 'pipe', 'ignore'],
      detached: process.platform !== 'win32',
      shell: process.platform === 'win32',
    },
  )
  let exited = false
  let launchError: Error | undefined
  server.once('exit', () => (exited = true))
  server.once('error', (error) => (launchError = error))
  const output = createInterface({ input: server.stdout })
  let listening = false
  // Vite prints its Local URL after the strict bind succeeds. HTTP alone could come from another process.
  output.on('line', (line) => {
    const local = /^➜\s+Local:\s+(\S+)$/.exec(stripVTControlCharacters(line).trim())?.[1]
    if (local === `http://${PREVIEW_HOST}:${PORT}/`) listening = true
  })
  const deadline = performance.now() + PREVIEW_START_TIMEOUT
  try {
    for (;;) {
      // A server that exited (port taken: --strictPort) must not let us measure someone else's.
      if (exited || launchError)
        throw new Error(`vite preview could not start on port ${PORT}. Set BUDGET_PORT.`, {
          cause: launchError,
        })
      const remaining = Math.ceil(deadline - performance.now())
      if (remaining <= 0) throw new Error(`vite preview did not answer on ${origin}`)
      const ready = listening && (await previewReady(url, Math.min(PREVIEW_PROBE_TIMEOUT, remaining)))
      const timeLeft = deadline - performance.now()
      if (ready && timeLeft > 0 && !exited && !launchError) {
        return await run(origin, (target, options) => readPreviewPage(origin, target, options))
      }
      if (timeLeft > 0) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(PREVIEW_RETRY_DELAY, timeLeft)))
      }
    }
  } finally {
    output.close()
    stopPreview(server)
  }
}

function readAsset(file: string) {
  const asset = path.resolve(ASSETS, file)
  const relative = path.relative(ASSETS, asset)
  const error = `${file}: expected a regular asset inside dist/client/assets.`
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    throw new Error(error)

  const listed = lstatSync(asset)
  if (!listed.isFile() || path.relative(asset, realpathSync(asset)) !== '') throw new Error(error)

  // Refuse a different file if the build changes between checking the path and opening it.
  const fd = openSync(asset, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const opened = fstatSync(fd)
    if (!opened.isFile() || opened.dev !== listed.dev || opened.ino !== listed.ino) throw new Error(error)
    return readFileSync(fd)
  } finally {
    closeSync(fd)
  }
}

const utf8 = new TextDecoder('utf-8', { fatal: true })
function decodeText(bytes: ArrayBuffer | Buffer, label: string): string {
  try {
    return utf8.decode(bytes)
  } catch (error) {
    throw new Error(`${label}: invalid UTF-8.`, { cause: error })
  }
}

const sizes = new Map<string, Compressed>()
const size = (file: string) => {
  let s = sizes.get(file)
  if (!s) sizes.set(file, (s = compressedSize(readAsset(file))))
  return s
}
const sources = new Map<string, string>()
const read = (file: string) => {
  let s = sources.get(file)
  if (s === undefined) {
    const bytes = readAsset(file)
    s = decodeText(bytes, file)
    sources.set(file, s)
    sizes.set(file, compressedSize(bytes))
  }
  return s
}
const known = new Set(readdirSync(ASSETS))

const report: Record<string, Compressed & { files: number }> = {}
const checks: Array<[string, number, number]> = []
const legacyInitialEverywhere = new Set<string>()

await withServer(async (origin, readPage) => {
  for (const [page, budget] of Object.entries(PAGES)) {
    const response = await readPage(origin + page, {
      headers: { accept: 'text/html' },
      signal: AbortSignal.timeout(PAGE_TIMEOUT),
    })
    if (!response.ok) throw new Error(`${page}: HTTP ${response.status} while fetching the served HTML.`)
    const html = decodeText(await response.arrayBuffer(), page)
    const { roots, scripts, css, legacyScripts, legacyRoots } = htmlAssets(
      html,
      new URL(response.url || origin + page),
    )
    const missing = [...roots, ...css].filter((f) => !known.has(f))
    if (legacyRoots.length === 0 || missing.length > 0)
      throw new Error(
        `${page}: the served HTML does not match this build (${missing.join(', ') || 'no scripts'}).`,
      )
    const initial = staticClosure(roots, read)
    const entry = new Set(staticClosure(scripts, read))
    const route = new Set(initial.filter((f) => !entry.has(f)))
    // New references must not move a chunk out of an existing route or lazy budget.
    const legacyEntry = new Set(staticClosure(legacyScripts, read))
    for (const f of staticClosure(legacyRoots, read)) {
      if (!legacyEntry.has(f)) route.add(f)
      legacyInitialEverywhere.add(f)
    }
    for (const [kind, files, limit] of [
      ['initial JS', initial, budget.initialJs],
      ['route JS', [...route], budget.routeJs],
      ['CSS', css, budget.css],
    ] as const) {
      const label = `${page} ${kind}`
      const total = sumSizes(files.map(size), label)
      report[label] = { ...total, files: files.length }
      checks.push([label, total.gzip, limit])
    }
  }
})

for (const [name, { pattern, budget }] of Object.entries(LAZY)) {
  const match = [...known].filter((f) => pattern.test(f))
  if (match.length !== 1) {
    console.error(
      `lazy ${name}: expected one chunk matching ${pattern}, found ${match.join(', ') || 'none'}.`,
    )
    process.exit(1)
  }
  const files = staticClosure(match, read).filter((f) => !legacyInitialEverywhere.has(f))
  const label = `lazy ${name}`
  const total = sumSizes(files.map(size), label)
  report[label] = { ...total, files: files.length }
  checks.push([label, total.gzip, budget])
}

if (json) console.log(JSON.stringify(report, null, 2))
for (const [label, s] of Object.entries(report)) {
  console.log(
    `  ${label.padEnd(22)} ${kb(s.gzip).padStart(9)} gzip ${kb(s.brotli).padStart(9)} br ${kb(s.raw).padStart(9)} raw (${s.files} files)`,
  )
}
const detail = new Map(checks.map(([label, actual, budget]) => [label, `${kb(actual)} / ${kb(budget)} gzip`]))
let failed = false
for (const { label, ok, reason } of budgetVerdicts(checks)) {
  failed ||= !ok
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}: ${reason ?? detail.get(label)}`)
}
if (failed) {
  console.error('\nBundle budget exceeded. Find the cause before raising a budget (see the stack skill).')
  process.exit(1)
}
