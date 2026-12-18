// The scratch-app harness the generator tests share (#710). Each generator runs in a scratch copy
// of the app's files. The fake pnpm logs tool calls and supplies Drizzle's expected SQL output.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'

import { afterAll, beforeAll } from 'vitest'

const PACK = join(import.meta.dirname, '../..')
export const MOD = 'dry-widgets'
export const DRIZZLE_OUT = `out=migrations
if [ "$6" = --config ]; then out="$(dirname "$7")/migrations"; fi`
let root = ''
let counter = 0

/** Every directory and file under a folder, files with a hash of their bytes. */
export function snapshot(dir: string): string[] {
  const walk = (folder: string): string[] =>
    readdirSync(folder).flatMap((name) => {
      const path = join(folder, name)
      const rel = relative(dir, path)
      if (statSync(path).isDirectory()) return [`dir ${rel}`, ...walk(path)]
      return [`file ${rel} ${createHash('sha256').update(readFileSync(path)).digest('hex')}`]
    })
  return walk(dir).sort()
}

export type Run = { status: number | null; stdout: string; stderr: string; pnpmCalls: string }

/** Runs one generator script of the pack with the scratch folder as the app's root. */
export function generate(cwd: string, script: string, args: string[], nodeArgs: string[] = []): Run {
  const log = join(root, `pnpm-${counter++}.log`)
  const r = spawnSync(process.execPath, [...nodeArgs, join(PACK, 'scripts/generate', script), ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}`, PNPM_LOG: log },
  })
  const pnpmCalls = existsSync(log) ? readFileSync(log, 'utf8') : ''
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, pnpmCalls }
}

/** A new scratch app: the files the generators touch, and optionally a generated module. */
export function scratch(withModule: boolean): string {
  const dir = join(root, `app-${counter++}`)
  cpSync(withModule ? join(root, 'base-with-module') : join(root, 'base'), dir, { recursive: true })
  return dir
}

/** Call once in a test file: makes the scratch bases before the tests and removes them after. */
export function withScratchApps() {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'generate-dry-'))
    mkdirSync(join(root, 'bin'))
    const fake = join(root, 'bin/pnpm')
    writeFileSync(
      fake,
      `#!/bin/sh
echo "$@" >> "$PNPM_LOG"
if [ "$2" = drizzle-kit ]; then
  ${DRIZZLE_OUT}
  mkdir -p "$out"
  echo "CREATE TABLE $5 (id text);" > "$out/0002_$5.sql"
fi
`,
    )
    chmodSync(fake, 0o755)
    // Only the files the generators read and edit, so the app's own modules and routes (which a
    // person renames or deletes) never matter. Made-up `dry-` names can't be taken by an app.
    const base = join(root, 'base')
    for (const file of [
      'src/routes/__root.tsx',
      'src/routes/index.tsx',
      'src/routeTree.gen.ts',
      'src/server/composition.ts',
      'e2e/helpers.ts',
      'drizzle.config.ts',
    ]) {
      mkdirSync(dirname(join(base, file)), { recursive: true })
      cpSync(join(PACK, file), join(base, file))
    }
    cpSync(base, join(root, 'base-with-module'), { recursive: true })
    const withModule = join(root, 'base-with-module')
    const made = generate(withModule, 'new-module.ts', [MOD])
    if (made.status !== 0) throw new Error(`Could not make the scratch module: ${made.stderr}`)
    mkdirSync(join(withModule, 'src/modules/bare/hooks'), { recursive: true })
    writeFileSync(join(withModule, 'src/modules/bare/hooks/use-bare.ts'), '')
  }, 60_000)

  afterAll(() => {
    if (root.startsWith(tmpdir())) rmSync(root, { recursive: true, force: true })
  })
}

/** What a generator says on stderr for a flag that looks like a mistyped `--dry`. */
export const DID_YOU_MEAN = (flag: string) => `Unknown flag ${flag}. Did you mean --dry?\n`

export const section = (out: string, heading: string) => {
  const lines = out.split('\n')
  const at = lines.indexOf(`${heading}:`)
  if (at === -1) return []
  const rest = lines.slice(at + 1)
  const end = rest.findIndex((l) => !l.startsWith('  '))
  return (end === -1 ? rest : rest.slice(0, end)).map((l) => l.trim()).sort()
}

export const GENERATORS = [
  { name: 'new:module', script: 'new-module.ts', args: [MOD], withModule: false },
  {
    name: 'new:module --no-route',
    script: 'new-module.ts',
    args: [MOD, '--no-route'],
    withModule: false,
  },
  { name: 'new:route', script: 'new-route.ts', args: ['dry-reports/weekly', MOD], withModule: true },
  { name: 'new:section', script: 'new-section.ts', args: [MOD, 'overdue'], withModule: true },
  { name: 'new:component', script: 'new-component.ts', args: [MOD, 'dry-badge'], withModule: true },
  { name: 'new:table', script: 'new-table.ts', args: [MOD, 'dry-labels'], withModule: true },
]

/** What a real run created and changed, from the tree before and after. */
export function realChanges(before: string[], after: string[]) {
  const files = (s: string[]) =>
    new Map(s.filter((l) => l.startsWith('file ')).map((l) => [l.split(' ')[1], l]))
  const was = files(before)
  const now = files(after)
  const created = [...now.keys()].filter((p) => !was.has(p ?? ''))
  const edited = [...now.keys()].filter((p) => was.has(p ?? '') && was.get(p ?? '') !== now.get(p ?? ''))
  return { created: created.sort(), edited: edited.sort() }
}
