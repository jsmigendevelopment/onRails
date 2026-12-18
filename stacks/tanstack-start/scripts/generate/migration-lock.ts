import { mkdirSync, rmdirSync } from 'node:fs'

import { fail } from './lib.ts'

const LOCK = '.onrails-migration.lock'

/** Keep the migration tree exclusive until the command and any rollback have finished. */
export function lockMigrations() {
  try {
    mkdirSync(LOCK)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
    fail(
      'Another migration command is running. Retry once it finishes. ' +
        'After a forced stop, remove the empty .onrails-migration.lock directory only if no migration command is running.',
    )
  }
  process.once('exit', () => rmdirSync(LOCK))
}

/** Keep live migrations locked until Drizzle exits, even if the generator receives a signal first. */
export function lockLiveMigrations() {
  lockMigrations()
  process.on('SIGINT', () => {
    process.exitCode ??= 130
  })
  process.on('SIGTERM', () => {
    process.exitCode ??= 143
  })
}
