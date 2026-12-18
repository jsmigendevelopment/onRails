import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { generate, MOD, scratch, section, snapshot, withScratchApps } from './harness.ts'

withScratchApps()

it('AC-2325-1: the first real module passes typed lint and writes CREATE TABLE SQL', () => {
  const dir = scratch(false)
  const pack = join(import.meta.dirname, '../..')
  // Start with the pack's sources and configs, without any previously generated Worker declarations.
  for (const path of [
    'package.json',
    'wrangler.jsonc',
    'eslint.config.js',
    // The entry point can import sibling rule files, so copy the same rules the app loads.
    ...readdirSync(pack).filter((file) => file.startsWith('eslint-rules.') && file.endsWith('.js')),
    '.prettierrc.json',
    'tsconfig.json',
    'tsconfig.app.json',
    'tsconfig.node.json',
    'scripts/generate',
    // Typed lint resolves the Playwright fixture imported by generated specs.
    'e2e/gate.ts',
    'e2e/gate-headers.ts',
    'src',
    'migrations',
  ]) {
    cpSync(join(pack, path), join(dir, path), { recursive: true })
  }
  symlinkSync(join(pack, 'node_modules'), join(dir, 'node_modules'), 'junction')

  // The test also ships to apps that have already followed the tasks example.
  const name = existsSync(join(dir, 'src/modules/tasks')) ? MOD : 'tasks'
  const migrations = join(dir, 'migrations')
  const before = new Set(readdirSync(migrations))
  const bindings = join(dir, 'worker-configuration.d.ts')
  expect(existsSync(bindings)).toBe(false)
  const run = spawnSync('pnpm', ['new:module', name], {
    cwd: dir,
    // An implicit reinstall in the scratch app would write through the link to the real installation.
    env: { ...process.env, pnpm_config_verify_deps_before_run: 'false' },
    encoding: 'utf8',
    shell: process.platform === 'win32',
    timeout: 90_000,
  })
  expect(run.status, run.error?.message ?? run.stdout + run.stderr).toBe(0)
  expect(existsSync(bindings)).toBe(true)
  const added = readdirSync(migrations).filter((file) => file.endsWith('.sql') && !before.has(file))
  expect(added).toHaveLength(1)
  const sql = added.map((file) => readFileSync(join(migrations, file), 'utf8'))
  expect(sql[0]).toMatch(
    name === 'tasks' ? /CREATE TABLE [`"]tasks[`"] \(/ : /CREATE TABLE [`"]dry_widgets[`"] \(/,
  )
}, 100_000)

it('AC-2325-1: a fresh module gets Worker types before typed lint and migration generation', () => {
  const dir = scratch(false)
  expect(existsSync(join(dir, 'worker-configuration.d.ts'))).toBe(false)
  const run = generate(dir, 'new-module.ts', [MOD])
  expect(run.status, run.stderr).toBe(0)
  const calls = run.pnpmCalls.trim().split('\n')
  expect(calls).toEqual([
    'cf-typegen',
    expect.stringMatching(/^exec eslint --fix /),
    expect.stringMatching(/^exec prettier --write /),
    // #2330: migrations generate into an isolated folder, published only after drizzle-kit succeeds.
    expect.stringMatching(
      /^exec drizzle-kit generate --name dry_widgets --config \.onrails-migration-[A-Za-z0-9]{6}\/drizzle\.config\.ts$/,
    ),
  ])
  expect(calls[1]).toContain('src/server/composition.ts')
  expect(calls[1]).toContain(`src/modules/${MOD}/server/${MOD}.repository.test.ts`)
})

it('reuses existing Worker declarations for both the plan and the real run', () => {
  const dir = scratch(false)
  writeFileSync(join(dir, 'worker-configuration.d.ts'), 'interface Env {}\n')
  const plan = generate(dir, 'new-module.ts', [MOD, '--dry'])
  expect(plan.status, plan.stderr).toBe(0)
  expect(plan.stdout).not.toContain('cf-typegen')
  const run = generate(dir, 'new-module.ts', [MOD])
  expect(run.status, run.stderr).toBe(0)
  expect(run.pnpmCalls).toMatch(/^exec eslint --fix /)
  expect(run.pnpmCalls).not.toContain('cf-typegen')
})

it('AC-2325-2: --dry plans type generation before lint without writing files or starting tools', () => {
  const dir = scratch(false)
  const before = snapshot(dir)
  const run = generate(dir, 'new-module.ts', [MOD, '--dry'])
  expect(run.status, run.stderr).toBe(0)
  expect(snapshot(dir)).toEqual(before)
  expect(run.pnpmCalls).toBe('')
  expect(section(run.stdout, 'Would create')).toContain(`src/routes/${MOD}.tsx`)
  expect(section(run.stdout, 'Would edit')).toContain('src/server/composition.ts')
  expect(run.stdout).toMatch(
    /Would run:\n {2}pnpm cf-typegen\n {2}eslint --fix .*\n {2}drizzle-kit generate --name dry_widgets /,
  )
})
