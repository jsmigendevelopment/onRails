// A short failure report for one targeted check, between edits. Run the failing test with Vitest's
// JSON reporter beside the usual one, then point this at the file:
//   pnpm test <file> -t '<check ID>' --reporter=default --reporter=json --outputFile=/tmp/targeted.json
//   node scripts/checks/targeted-failure.ts /tmp/targeted.json
// For each failed test it prints the check ID from the title, the revision, a rerun of that one
// test and the first stack frame in the app's own code, or "unknown". It never prints the error
// message or raw output (they can hold keys or tokens), and it exits 1 while anything failed.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

interface Assertion {
  title?: unknown
  status?: unknown
  failureMessages?: unknown
}
interface FileResult {
  name?: unknown
  status?: unknown
  message?: unknown
  assertionResults?: unknown
}

export interface Diagnosis {
  lines: string[]
  /** 1 while a test failed, 0 when none did, 2 when the input isn't a Vitest JSON report. */
  exitCode: 0 | 1 | 2
}

const CHECK_ID = /\bAC-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+\b/
// `at fn (path:line:col)` or `at path:line:col`; the path may be a file:// URL.
const FRAME = /^\s*at (?:.*? \()?(.+?):(\d+):(\d+)\)?\s*$/

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const text = (v: unknown) => (typeof v === 'string' ? v : '')

/** The first frame in a file under `root` and outside node_modules, as `path:line:col` from `root`. */
function firstAppFrame(stacks: string[], root: string): string {
  for (const line of stacks.join('\n').split('\n')) {
    const [, path = '', row, col] = FRAME.exec(line) ?? []
    const file = path.startsWith('file://') ? fileURLToPath(path) : path
    if (!isAbsolute(file)) continue
    const rel = relative(root, file)
    if (rel.startsWith('..') || isAbsolute(rel) || rel.split(/[\\/]/).includes('node_modules')) continue
    return `${rel}:${row}:${col}`
  }
  return 'unknown'
}

/** `s` as one single-quoted shell word. */
const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`
/** One shell word that Vitest's `-t` matches as the literal title. */
const titleArg = (title: string) => quote(title.replace(/\s+/g, ' ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))

function block(file: string, title: string | undefined, stacks: string[], root: string, revision: string) {
  const id = title ? (CHECK_ID.exec(title)?.[0] ?? 'unknown') : 'unknown'
  const rerun = `pnpm test ${/^[\w./@-]+$/.test(file) ? file : quote(file)}`
  return [
    `- check: ${id}`,
    `  test: ${file}${title ? ` > ${title.replace(/\s+/g, ' ')}` : ' (failed before any test ran)'}`,
    `  revision: ${revision}`,
    `  first app frame: ${firstAppFrame(stacks, root)}`,
    `  rerun: ${title ? `${rerun} -t ${titleArg(title)}` : rerun}`,
  ]
}

/** Turns a Vitest JSON report into the short failure report. `root` is the app folder. */
export function diagnose(report: unknown, ctx: { root: string; revision: string }): Diagnosis {
  const files = (report as { testResults?: unknown } | null)?.testResults
  if (!Array.isArray(files))
    return { lines: ['targeted-failure: not a Vitest JSON report (no testResults).'], exitCode: 2 }
  const out: string[] = []
  for (const f of files as FileResult[]) {
    const file = relative(ctx.root, text(f.name)) || text(f.name)
    const failed = asArray(f.assertionResults).filter(
      (a) => (a as Assertion).status === 'failed',
    ) as Assertion[]
    for (const a of failed)
      out.push(...block(file, text(a.title), asArray(a.failureMessages).map(text), ctx.root, ctx.revision))
    if (!failed.length && f.status === 'failed')
      out.push(...block(file, undefined, [text(f.message)], ctx.root, ctx.revision))
  }
  if (!out.length) return { lines: ['targeted-failure: no failed test in the report.'], exitCode: 0 }
  const count = out.filter((l) => l.startsWith('- ')).length
  return { lines: [`targeted-failure: ${count} failed`, ...out], exitCode: 1 }
}

/** HEAD's short hash, marked when the checkout has changes; "unknown" outside git. */
function revision(cwd: string): string {
  const git = (...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' })
  const head = git('rev-parse', '--short=12', 'HEAD')
  if (head.status !== 0) return 'unknown'
  const dirty = git('status', '--porcelain').stdout.trim() !== ''
  return `${head.stdout.trim()}${dirty ? ' (uncommitted changes)' : ''}`
}

function main(path: string | undefined): number {
  if (!path) {
    console.error('Usage: node scripts/checks/targeted-failure.ts <vitest-json-report>')
    return 2
  }
  let report: unknown
  try {
    report = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    console.error(`targeted-failure: can't read ${path} as JSON (${(error as Error).name}).`)
    return 2
  }
  const root = process.cwd()
  const { lines, exitCode } = diagnose(report, { root, revision: revision(root) })
  console.log(lines.join('\n'))
  return exitCode
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) process.exit(main(process.argv[2]))
