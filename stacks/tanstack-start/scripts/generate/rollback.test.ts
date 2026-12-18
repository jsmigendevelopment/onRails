import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, it } from 'vitest'

import { DRIZZLE_OUT, generate, MOD, scratch, snapshot, withScratchApps } from './harness.ts'

withScratchApps()

it.each(['INT', 'TERM'])(
  'AC-2330-2: WHEN SIG%s interrupts lint THEN the original app is restored and retry works',
  (signal) => {
    const dir = scratch(false)
    const pnpm = join(dir, '../bin/pnpm')
    const original = readFileSync(pnpm)
    const before = snapshot(dir)
    // The fake runs directly under the generator. Interrupt both as a terminal or timeout would.
    writeFileSync(
      pnpm,
      `#!/bin/sh
if [ "$2" = eslint ]; then
  echo generated > worker-configuration.d.ts
  kill -s ${signal} "$PPID" && echo ${signal} > "$PNPM_LOG"
  exit 1
fi
`,
    )
    try {
      const run = generate(dir, 'new-module.ts', [MOD])
      expect(run.pnpmCalls.trim()).toBe(signal)
      expect(run.status).not.toBe(0)
      expect(snapshot(dir)).toEqual(before)
    } finally {
      writeFileSync(pnpm, original)
    }
    expect(generate(dir, 'new-module.ts', [MOD]).status).toBe(0)
  },
)

it('AC-2330-2: WHEN lint exits zero after SIGTERM THEN generation rolls back and retry works', () => {
  const dir = scratch(false)
  const pnpm = join(dir, '../bin/pnpm')
  const original = readFileSync(pnpm, 'utf8')
  const before = snapshot(dir)
  writeFileSync(
    pnpm,
    original.replace(
      'if [ "$2" = drizzle-kit ]; then',
      `if [ "$2" = eslint ]; then
  kill -s TERM "$PPID" && echo delivered >> "$PNPM_LOG"
  exit 0
fi
if [ "$2" = drizzle-kit ]; then`,
    ),
  )
  try {
    const run = generate(dir, 'new-module.ts', [MOD, '--no-route'])
    expect(run.pnpmCalls).toContain('delivered')
    expect(run.pnpmCalls).not.toContain('drizzle-kit')
    expect(run.status).toBe(143)
    expect(run.stdout).not.toContain('Created or changed')
    expect(snapshot(dir)).toEqual(before)
  } finally {
    writeFileSync(pnpm, original)
  }
  expect(generate(dir, 'new-module.ts', [MOD, '--no-route']).status).toBe(0)
})

it('AC-2330-2: WHEN a module cannot be wired THEN no output is left behind and retry works', () => {
  const dir = scratch(false)
  const helpers = join(dir, 'e2e/helpers.ts')
  const original = readFileSync(helpers)
  writeFileSync(helpers, 'export const ROUTES = []')
  const before = snapshot(dir)
  const run = generate(dir, 'new-module.ts', [MOD])
  expect(run.status).toBe(1)
  expect(run.stderr).toMatch(/Could not update e2e\/helpers\.ts/)
  expect(snapshot(dir)).toEqual(before)
  writeFileSync(helpers, original)
  expect(generate(dir, 'new-module.ts', [MOD]).status).toBe(0)
})

it.each(['route', 'no route'])(
  'AC-2330-2: WHEN migration fails THEN previous files survive and generation can be retried (%s)',
  (route) => {
    const flags = route === 'route' ? [] : ['--no-route']
    const dir = scratch(false)
    mkdirSync(join(dir, 'migrations/meta'), { recursive: true })
    writeFileSync(join(dir, 'migrations/meta/_journal.json'), 'original')
    const pnpm = join(dir, '../bin/pnpm')
    const original = readFileSync(pnpm)
    const before = snapshot(dir)
    writeFileSync(
      pnpm,
      `#!/bin/sh
if [ "$2" = drizzle-kit ]; then
  ${DRIZZLE_OUT}
  echo changed > "$out/meta/_journal.json"
  echo partial > "$out/0002_dry_widgets.sql"
  exit 1
fi
`,
    )
    try {
      const run = generate(dir, 'new-module.ts', [MOD, ...flags])
      expect(run.status).toBe(1)
      expect(run.stderr).toContain('drizzle-kit')
      expect(snapshot(dir)).toEqual(before)
    } finally {
      writeFileSync(pnpm, original)
    }
    expect(generate(dir, 'new-module.ts', [MOD, ...flags]).status).toBe(0)
  },
)

it.each(['missing', 'empty'])(
  'AC-2330-2: WHEN Drizzle exits zero but the new migration is %s THEN roll back and allow retry',
  (output) => {
    const dir = scratch(false)
    mkdirSync(join(dir, 'migrations'))
    writeFileSync(join(dir, 'migrations/0001_dry_widgets.sql'), 'old migration')
    const before = snapshot(dir)
    const pnpm = join(dir, '../bin/pnpm')
    const original = readFileSync(pnpm)
    writeFileSync(
      pnpm,
      `#!/bin/sh
if [ "$2" = drizzle-kit ]; then
  ${DRIZZLE_OUT}
  ${output === 'empty' ? 'echo " " > "$out/0002_dry_widgets.sql"' : 'echo "SyntaxError" >&2'}
fi
exit 0
`,
    )
    try {
      const run = generate(dir, 'new-module.ts', [MOD])
      expect(run.status).toBe(1)
      expect(run.stderr).toContain('migration')
      expect(snapshot(dir)).toEqual(before)
    } finally {
      writeFileSync(pnpm, original)
    }
    expect(generate(dir, 'new-module.ts', [MOD]).status).toBe(0)
  },
)

it.each([0, 1])(
  'AC-2330-2: WHEN a concurrent migration is written THEN it survives Drizzle exit %s',
  (status) => {
    const dir = scratch(false)
    mkdirSync(join(dir, 'migrations'))
    const before = snapshot(dir)
    const pnpm = join(dir, '../bin/pnpm')
    const original = readFileSync(pnpm)
    writeFileSync(
      pnpm,
      `#!/bin/sh
if [ "$2" = drizzle-kit ]; then
  ${DRIZZLE_OUT}
  mkdir -p "$out"
  echo partial > "$out/0002_dry_widgets.sql"
  sh -c 'echo unrelated > migrations/0002_other_change.sql'
  exit ${status}
fi
`,
    )
    try {
      const run = generate(dir, 'new-module.ts', [MOD, '--no-route'])
      expect(run.status).toBe(1)
      expect(run.stderr).toContain(
        status === 0 ? 'Migrations changed during module generation' : 'drizzle-kit',
      )
      expect(readFileSync(join(dir, 'migrations/0002_other_change.sql'), 'utf8')).toBe('unrelated\n')
      expect(snapshot(dir).filter((row) => !row.includes('0002_other_change.sql'))).toEqual(before)
    } finally {
      writeFileSync(pnpm, original)
    }
    expect(generate(dir, 'new-module.ts', [MOD, '--no-route']).status).toBe(0)
  },
)

it.each([
  { command: 'db:generate', script: 'db-generate.ts', args: ['--name', 'other'] },
  { command: 'new:table', script: 'new-table.ts', args: ['existing', 'other'] },
])(
  'AC-2330-2: WHEN $command starts during publishing THEN it can retry without overwriting the journal',
  ({ command, script, args }) => {
    const dir = scratch(false)
    const journal = 'migrations/meta/_journal.json'
    const table = 'src/modules/existing/server/other.table.ts'
    mkdirSync(join(dir, 'src/modules/existing/server'), { recursive: true })
    mkdirSync(join(dir, 'migrations/meta'), { recursive: true })
    writeFileSync(join(dir, journal), 'original')
    symlinkSync(fileURLToPath(new URL('../', import.meta.url)), join(dir, 'scripts'), 'junction')

    const pnpm = join(dir, '../bin/pnpm')
    const original = readFileSync(pnpm, 'utf8')
    const manualDrizzle = join(dir, '../bin/drizzle-kit')
    writeFileSync(
      manualDrizzle,
      `#!/bin/sh
[ "$*" = 'generate --name other' ] || exit 2
echo unrelated >> ${journal}
`,
      { mode: 0o755 },
    )
    writeFileSync(
      pnpm,
      original
        .replace(
          'if [ "$2" = drizzle-kit ]; then',
          `if [ "$5" = other ]; then
  shift 2
  exec drizzle-kit "$@"
fi
if [ "$2" = drizzle-kit ]; then`,
        )
        .replace(
          '  mkdir -p "$out"',
          `  mkdir -p "$out/meta"
  echo generated > "$out/meta/_journal.json"
  echo snapshot > "$out/meta/0002_snapshot.json"`,
        ),
    )

    // Start the normal package command once the live comparison has passed and SQL is being installed.
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      scripts: Record<string, string>
    }
    const entry = `scripts/generate/${script}`
    expect(pkg.scripts[command]).toBe(`node ${entry}`)
    const writerArgs = [entry, ...args]
    const preload = join(dir, 'competing-writer.cjs')
    writeFileSync(
      preload,
      `const fs = require('node:fs')
const { spawnSync } = require('node:child_process')
const { syncBuiltinESMExports } = require('node:module')
const link = fs.linkSync
fs.linkSync = (source, destination) => {
  if (destination === ${JSON.stringify(join('migrations', '0002_dry_widgets.sql'))}) {
    const writer = spawnSync(process.execPath, ${JSON.stringify(writerArgs)}, { encoding: 'utf8', timeout: 5000 })
    fs.writeFileSync('competing-writer.json', JSON.stringify({
      status: writer.status,
      stderr: writer.stderr,
      journal: fs.readFileSync(${JSON.stringify(journal)}, 'utf8'),
      tableExists: fs.existsSync(${JSON.stringify(table)}),
    }))
  }
  return link(source, destination)
}
syncBuiltinESMExports()
`,
    )
    try {
      const run = generate(dir, 'new-module.ts', [MOD, '--no-route'], ['--require', preload])
      expect(run.stderr).toBe('')
      expect(run.status).toBe(0)
      const competing: unknown = JSON.parse(readFileSync(join(dir, 'competing-writer.json'), 'utf8'))
      expect(competing).toHaveProperty('status', 1)
      expect(competing).toHaveProperty(
        'stderr',
        expect.stringContaining('Another migration command is running'),
      )
      expect(competing).toHaveProperty('journal', 'original')
      expect(competing).toHaveProperty('tableExists', false)
      expect(readFileSync(join(dir, journal), 'utf8')).toBe('generated\n')
      const retry = generate(dir, script, args)
      expect(retry.status).toBe(0)
      if (command === 'new:table') expect(readFileSync(join(dir, table), 'utf8')).toContain('other')
      expect(readFileSync(join(dir, journal), 'utf8')).toBe('generated\nunrelated\n')
    } finally {
      writeFileSync(pnpm, original)
    }
  },
)

it('AC-2330-2: WHEN lint fails THEN generated bindings roll back and unrelated migrations survive', () => {
  const dir = scratch(false)
  const pnpm = join(dir, '../bin/pnpm')
  const original = readFileSync(pnpm)
  const before = snapshot(dir)
  writeFileSync(
    pnpm,
    `#!/bin/sh
if [ "$2" = eslint ]; then
  echo generated > worker-configuration.d.ts
  mkdir -p migrations
  echo unrelated > migrations/another.sql
  exit 1
fi
`,
  )
  try {
    const run = generate(dir, 'new-module.ts', [MOD])
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('eslint')
    expect(readFileSync(join(dir, 'migrations/another.sql'), 'utf8')).toBe('unrelated\n')
    expect(snapshot(dir).filter((row) => !row.includes(' migrations'))).toEqual(before)
  } finally {
    writeFileSync(pnpm, original)
  }
})
