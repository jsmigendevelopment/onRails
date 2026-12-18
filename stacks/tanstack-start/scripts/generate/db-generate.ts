import { generateMigration } from './lib.ts'
import { lockLiveMigrations } from './migration-lock.ts'

lockLiveMigrations()
try {
  await generateMigration(process.argv.slice(2))
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode ??= 1
}
