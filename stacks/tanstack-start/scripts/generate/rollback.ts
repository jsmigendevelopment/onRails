import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { DRY, fail } from './lib.ts'

const migrations = () =>
  existsSync('migrations')
    ? readdirSync('migrations', { recursive: true, encoding: 'utf8' }).map((p) => join('migrations', p))
    : []

// Drizzle can exit successfully even when a malformed snapshot prevented it from writing SQL.
function checkMigration(name: string, existing: Set<string>) {
  const sql = migrations().find(
    (path) =>
      !existing.has(path) &&
      dirname(path) === 'migrations' &&
      /^\d+_(.+)\.sql$/.exec(basename(path))?.[1] === name,
  )
  if (!sql || !lstatSync(sql).isFile() || !readFileSync(sql, 'utf8').trim())
    fail(`No new SQL migration for ${name}. Check the Drizzle output and retry.`)
}

/** Save only generator outputs. Never replace a whole source folder to undo a failed run. */
export function beginModule(paths: string[], withRoute: boolean) {
  if (DRY) return { beginMigration: () => undefined, finish: () => undefined }

  const before = new Map<string, Buffer>()
  const created = new Set<string>()
  const folders = new Set<string>()
  function remember(path: string) {
    if (existsSync(path)) {
      before.set(path, readFileSync(path))
      return
    }
    created.add(path)
    for (let dir = dirname(path); !existsSync(dir); dir = dirname(dir)) folders.add(dir)
  }

  paths.forEach(remember)
  remember('worker-configuration.d.ts')
  if (withRoute) {
    remember('e2e/helpers.ts')
    remember('src/routeTree.gen.ts')
    for (const dir of ['.tanstack', '.tanstack/tmp']) if (!existsSync(dir)) folders.add(dir)
  }

  // Drizzle chooses the SQL and snapshot filenames and updates its existing journal.
  let existing: Set<string> | undefined
  function beginMigration() {
    existing = new Set(migrations())
    for (const path of existing) if (lstatSync(path).isFile()) remember(path)
    if (!existsSync('migrations')) folders.add('migrations')
  }

  // fail() calls process.exit(), so a finally block alone cannot cover missing anchors.
  function rollback() {
    if (existing)
      for (const path of migrations()) {
        if (existing.has(path)) continue
        if (lstatSync(path).isDirectory()) folders.add(path)
        else if (/\.(sql|json)$/.test(path)) created.add(path)
      }
    for (const path of created) rmSync(path, { force: true })
    for (const [path, contents] of before) {
      if (existsSync(path) && readFileSync(path).equals(contents)) continue
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, contents)
    }
    for (const dir of [...folders].sort((a, b) => b.length - a.length)) {
      if (existsSync(dir) && !readdirSync(dir).length) rmdirSync(dir)
    }
  }
  // Default signal termination skips the exit event. A tool wrapper can forward the same signal again during cleanup.
  const interrupt = () => process.exit(130)
  const terminate = () => process.exit(143)
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', terminate)
  process.once('exit', rollback)
  function finish(name: string) {
    if (!existing) fail('Module migration was never started.')
    checkMigration(name, existing)
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', terminate)
    process.off('exit', rollback)
  }
  return { beginMigration, finish }
}
