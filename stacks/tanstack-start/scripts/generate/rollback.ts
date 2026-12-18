import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { setImmediate } from 'node:timers/promises'

import { DRY, fail } from './lib.ts'

const MIGRATIONS = 'migrations'
const JOURNAL = join('meta', '_journal.json')

function migrationFiles(dir: string) {
  const files = new Map<string, Buffer>()
  const root = lstatSync(dir, { throwIfNoEntry: false })
  if (!root) return files
  if (!root.isDirectory()) fail(`${dir} must be a directory.`)
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue
    const path = join(entry.parentPath, entry.name)
    if (!entry.isFile()) fail(`${path} must be a regular file.`)
    files.set(relative(dir, path), readFileSync(path))
  }
  return files
}

// Drizzle can exit successfully even when a malformed snapshot prevented it from writing SQL.
function checkMigration(name: string, staged: Map<string, Buffer>, existing: Map<string, Buffer>) {
  const sql = [...staged].some(
    ([path, contents]) =>
      !existing.has(path) &&
      dirname(path) === '.' &&
      /^\d+_(.+)\.sql$/.exec(path)?.[1] === name &&
      contents.toString('utf8').trim(),
  )
  if (!sql) fail(`No new SQL migration for ${name}. Check the Drizzle output and retry.`)
}

function publishMigration(
  name: string,
  out: string,
  existing: Map<string, Buffer>,
  install: (source: string, path: string, previous: Buffer | undefined) => void,
) {
  const staged = migrationFiles(out)
  checkMigration(name, staged, existing)

  const live = migrationFiles(MIGRATIONS)
  if (live.size !== existing.size || [...live].some(([path, bytes]) => !existing.get(path)?.equals(bytes)))
    fail('Migrations changed during module generation. Retry with the latest migrations.')

  // Publish the journal after the new SQL and snapshots it refers to.
  const entries = [...staged].filter(([path]) => path !== JOURNAL)
  const journal = staged.get(JOURNAL)
  if (journal) entries.push([JOURNAL, journal])
  for (const [path, contents] of entries) {
    const previous = existing.get(path)
    if (!previous?.equals(contents)) install(join(out, path), join(MIGRATIONS, path), previous)
  }
}

/** Keep the contents of edited files and the names of outputs this run creates. */
function moduleOutputs(paths: string[], withRoute: boolean) {
  const before = new Map<string, Buffer>()
  const created = new Set<string>()
  const folders = new Set<string>()
  function rememberFolders(path: string) {
    for (let dir = dirname(path); !existsSync(dir); dir = dirname(dir)) folders.add(dir)
  }
  function remember(path: string) {
    if (existsSync(path)) {
      before.set(path, readFileSync(path))
      return
    }
    created.add(path)
    rememberFolders(path)
  }

  paths.forEach(remember)
  remember('worker-configuration.d.ts')
  if (withRoute) {
    remember('e2e/helpers.ts')
    remember('src/routeTree.gen.ts')
    for (const dir of ['.tanstack', '.tanstack/tmp']) if (!existsSync(dir)) folders.add(dir)
  }

  function install(source: string, path: string, previous: Buffer | undefined) {
    rememberFolders(path)
    mkdirSync(dirname(path), { recursive: true })
    if (previous) {
      renameSync(source, path)
      before.set(path, previous)
    } else {
      linkSync(source, path)
      created.add(path)
    }
  }

  function restore() {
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
  return { install, restore }
}

export function beginModule(paths: string[], withRoute: boolean) {
  if (DRY)
    return { beginMigration: () => undefined, checkInterrupted: () => undefined, finish: () => undefined }

  const outputs = moduleOutputs(paths, withRoute)
  let stage: string | undefined
  let existing: Map<string, Buffer>
  function beginMigration() {
    existing = migrationFiles(MIGRATIONS)
    stage = mkdtempSync('.onrails-migration-')
    const out = join(stage, MIGRATIONS)
    for (const [path, contents] of existing) {
      const copy = join(out, path)
      mkdirSync(dirname(copy), { recursive: true })
      writeFileSync(copy, contents)
    }
    const config = join(stage, 'drizzle.config.ts')
    writeFileSync(
      config,
      `import config from '../drizzle.config.ts'\nexport default { ...config, out: ${JSON.stringify(out)} }\n`,
    )
    return config
  }

  // fail() calls process.exit(), so a finally block alone cannot cover missing anchors.
  function rollback() {
    try {
      outputs.restore()
    } finally {
      if (stage) rmSync(stage, { recursive: true, force: true })
    }
  }
  // Let in-flight tools finish writing before rollback restores the files they touched.
  let interrupted: number | undefined
  const interrupt = () => {
    interrupted ??= 130
  }
  const terminate = () => {
    interrupted ??= 143
  }
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', terminate)
  // Restore the app and migration files before the lock's exit handler releases it.
  process.prependOnceListener('exit', rollback)
  async function checkInterrupted() {
    // A signal sent by a tool can arrive alongside its close event.
    await setImmediate()
    if (interrupted) process.exit(interrupted)
  }
  function finish(name: string) {
    if (!stage) fail('Module migration was never started.')
    publishMigration(name, join(stage, MIGRATIONS), existing, outputs.install)
    rmSync(stage, { recursive: true, force: true })
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', terminate)
    process.off('exit', rollback)
  }
  return { beginMigration, checkInterrupted, finish }
}
