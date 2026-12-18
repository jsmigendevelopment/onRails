import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, describe, expect, it } from 'vitest'

const SCRIPT = fileURLToPath(new URL('./db-generate.ts', import.meta.url))
const LOCK = '.onrails-migration.lock'
const dirs: string[] = []

// A fake pnpm that stands in for `pnpm exec drizzle-kit generate`: it logs its arguments, writes a
// migration when the table changed, and exits with the status the case asks for.
const FAKE_PNPM = `#!/bin/sh
[ "$1 $2 $3" = "exec drizzle-kit generate" ] || exit 2
shift 3
echo "$*" >> "$DRIZZLE_LOG"
[ -d ${LOCK} ] || { echo "no lock held" >> "$DRIZZLE_LOG"; exit 3; }
if [ "$TABLE_CHANGED" = 1 ]; then mkdir -p migrations && echo 'CREATE TABLE widgets;' > migrations/0001_widgets.sql; fi
exit "\${DRIZZLE_STATUS:-0}"
`

/** An isolated copy of an app: a git repo with a committed migrations folder and a fake pnpm on PATH. */
function app() {
  const root = mkdtempSync(join(tmpdir(), 'db-generate-'))
  dirs.push(root)
  const dir = join(root, 'app')
  const bin = join(root, 'bin')
  mkdirSync(join(dir, 'migrations'), { recursive: true })
  mkdirSync(bin)
  writeFileSync(join(dir, 'migrations/0000_init.sql'), 'CREATE TABLE items;\n')
  writeFileSync(join(bin, 'pnpm'), FAKE_PNPM, { mode: 0o755 })
  const git = (...args: string[]) =>
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 10_000,
    })
  git('init', '-q')
  git('add', '.')
  git('commit', '-qm', 'init')
  const log = join(root, 'drizzle.log')
  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [SCRIPT, ...args], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 10_000,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, DRIZZLE_LOG: log, ...env },
    })
  const drizzleCalls = () => (existsSync(log) ? readFileSync(log, 'utf8') : '')
  const unstaged = () => git('status', '--porcelain', 'migrations').stdout.trim()
  return { dir, run, drizzleCalls, unstaged }
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('pnpm db:generate', () => {
  it('leaves an unchanged app clean, forwards the arguments and releases the lock', () => {
    const { dir, run, drizzleCalls, unstaged } = app()
    const result = run(['--name', 'nothing'])
    expect(result.status).toBe(0)
    expect(drizzleCalls()).toBe('--name nothing\n')
    expect(unstaged()).toBe('')
    expect(existsSync(join(dir, LOCK))).toBe(false)
  })

  it('writes the missing migration, which the merge check then sees as uncommitted', () => {
    const { dir, run, unstaged } = app()
    const result = run([], { TABLE_CHANGED: '1' })
    expect(result.status).toBe(0)
    expect(unstaged()).toBe('?? migrations/0001_widgets.sql')
    expect(existsSync(join(dir, LOCK))).toBe(false)
  })

  it('refuses while another migration command holds the lock, and runs nothing', () => {
    const { dir, run, drizzleCalls } = app()
    mkdirSync(join(dir, LOCK))
    const result = run([], { TABLE_CHANGED: '1' })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Another migration command is running')
    expect(drizzleCalls()).toBe('')
    expect(existsSync(join(dir, LOCK))).toBe(true)
  })

  it('fails when drizzle-kit fails, and still releases the lock', () => {
    const { dir, run } = app()
    const result = run([], { DRIZZLE_STATUS: '4' })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('drizzle-kit generate failed (4)')
    expect(existsSync(join(dir, LOCK))).toBe(false)
  })
})
