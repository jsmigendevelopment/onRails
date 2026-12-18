import { generateMigration } from './lib.ts'
import { lockMigrations } from './migration-lock.ts'

lockMigrations()
// Hold the lock until Drizzle exits even if the wrapper receives a signal first.
process.on('SIGINT', () => {
  process.exitCode ??= 130
})
process.on('SIGTERM', () => {
  process.exitCode ??= 143
})
try {
  await generateMigration(process.argv.slice(2))
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode ??= 1
}
