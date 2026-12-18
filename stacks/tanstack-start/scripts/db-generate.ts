// `pnpm db:generate`: writes the SQL migration for changed tables (drizzle-kit generate), forwarding its
// arguments. `pnpm check:merge` runs it to catch a table change with no committed migration.
// It holds .onrails-migration.lock while Drizzle runs, so two migration commands never write the
// migrations folder at once.
import { spawn } from 'node:child_process'
import { mkdirSync, rmdirSync } from 'node:fs'

const LOCK = '.onrails-migration.lock'

/** Takes the lock, or stops with a message when another migration command holds it. */
function lockMigrations(): boolean {
  try {
    mkdirSync(LOCK)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
    console.error(
      'Another migration command is running. Retry once it finishes. ' +
        'After a forced stop, remove the empty .onrails-migration.lock directory only if no migration command is running.',
    )
    return false
  }
  process.once('exit', () => rmdirSync(LOCK))
  // Keep the lock until Drizzle exits, even when this process gets the signal first.
  process.on('SIGINT', () => (process.exitCode ??= 130))
  process.on('SIGTERM', () => (process.exitCode ??= 143))
  return true
}

function drizzleGenerate(args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn('pnpm', ['exec', 'drizzle-kit', 'generate', ...args], {
      stdio: 'inherit',
      shell: process.platform === 'win32',
    })
    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (code === 0) resolve()
      else reject(new Error(`drizzle-kit generate failed (${signal ?? code}).`))
    })
  })
}

if (lockMigrations()) {
  try {
    await drizzleGenerate(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode ??= 1
  }
} else {
  process.exitCode = 1
}
