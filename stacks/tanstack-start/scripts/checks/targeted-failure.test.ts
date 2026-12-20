import { spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, describe, expect, it } from 'vitest'

import { diagnose } from './targeted-failure'

const ROOT = '/work/app'
const SECRET = 'sk_live_SYNTHETIC0000000000'
const VITEST = `file://${ROOT}/node_modules/.pnpm/vitest@5.1.1/node_modules/vitest/dist/chunks/run.js`

/** One failed test in Vitest's `--reporter=json` shape, as `vitest run` writes it. */
function report(title: string, failure: string, file = `${ROOT}/src/modules/orders/orders.test.ts`) {
  return {
    success: false,
    numFailedTests: 1,
    testResults: [
      {
        name: file,
        status: 'failed',
        message: '',
        assertionResults: [
          {
            ancestorTitles: ['orders'],
            fullName: `orders ${title}`,
            title,
            status: 'failed',
            failureMessages: [failure],
          },
        ],
      },
    ],
  }
}

const framed = [
  `Error: charge refused for token=${SECRET}`,
  `    at Object.assert (file://${ROOT}/node_modules/.pnpm/chai@6.0.0/node_modules/chai/index.js:10:5)`,
  '    at processTicksAndRejections (node:internal/process/task_queues:105:5)',
  `    at chargeOrder (${ROOT}/src/modules/orders/server/orders.service.ts:42:11)`,
  `    at ${ROOT}/src/modules/orders/orders.test.ts:17:20`,
  `    at ${VITEST}:1695:35`,
  '    at new Promise (<anonymous>)',
].join('\n')

describe('targeted-failure', () => {
  it('AC-3144-R7-2: WHEN a targeted pack check exits nonzero THEN the report shows the check ID, revision, safe rerun and first application frame, and still fails', () => {
    const out = diagnose(report('AC-12-2: WHEN a visitor is signed out THEN the list answers 401', framed), {
      root: ROOT,
      revision: '0123456789ab (uncommitted changes)',
    })
    expect(out.exitCode).toBe(1)
    const text = out.lines.join('\n')
    expect(text).toContain('check: AC-12-2')
    expect(text).toContain('revision: 0123456789ab (uncommitted changes)')
    // The first frame in the app's own code, past chai and Node's internals, relative to the app.
    expect(text).toContain('first app frame: src/modules/orders/server/orders.service.ts:42:11')
    expect(text).toContain(
      "rerun: pnpm test src/modules/orders/orders.test.ts -t 'AC-12-2: WHEN a visitor is signed out THEN the list answers 401'",
    )
    // No raw output: never the error message, the secret in it, framework frames or absolute paths.
    expect(text).not.toContain(SECRET)
    expect(text).not.toContain('charge refused')
    expect(text).not.toContain('node_modules')
    expect(text).not.toContain(ROOT)
  })

  it('AC-3144-R7-2: WHEN no frame is in the app THEN the frame is unknown, not invented, and the command still fails', () => {
    const noFrame = [
      'AssertionError: expected 1 to be 2',
      `    at ${VITEST}:1695:35`,
      '    at /usr/lib/node/elsewhere.js:3:1',
      '    at new Promise (<anonymous>)',
    ].join('\n')
    const out = diagnose(report('renders the empty state', noFrame), { root: ROOT, revision: 'unknown' })
    expect(out.exitCode).toBe(1)
    const text = out.lines.join('\n')
    expect(text).toContain('first app frame: unknown')
    expect(text).toContain('check: unknown')
    expect(text).toContain('revision: unknown')
    expect(text).not.toContain('expected 1 to be 2')
  })

  it('AC-3144-R7-2: WHEN a title holds quotes or regex characters THEN the rerun matches it literally and stays one shell word', () => {
    const out = diagnose(report("AC-7-1: WHEN it's (rule 2) a $5 [total]? THEN ok", framed), {
      root: ROOT,
      revision: 'abc',
    })
    expect(out.lines.join('\n')).toContain(
      String.raw`-t 'AC-7-1: WHEN it'\''s \(rule 2\) a \$5 \[total\]\? THEN ok'`,
    )
  })

  it('AC-3144-R7-2: WHEN a file fails before any test runs THEN it is reported with its rerun, not passed', () => {
    const broken = {
      success: false,
      testResults: [
        {
          name: `${ROOT}/src/lib/money.test.ts`,
          status: 'failed',
          message: `Failed to load url ./money (resolved id: ./money). Does the file exist? ${SECRET}`,
          assertionResults: [],
        },
      ],
    }
    const out = diagnose(broken, { root: ROOT, revision: 'abc' })
    expect(out.exitCode).toBe(1)
    const text = out.lines.join('\n')
    expect(text).toContain('rerun: pnpm test src/lib/money.test.ts')
    expect(text).toContain('first app frame: unknown')
    expect(text).not.toContain(SECRET)
  })

  it('WHEN the report has no failure THEN it says so and exits 0; WHEN it is not a Vitest report THEN it exits 2', () => {
    expect(diagnose({ success: true, testResults: [] }, { root: ROOT, revision: 'abc' }).exitCode).toBe(0)
    const bad = diagnose({ hello: 'world' }, { root: ROOT, revision: 'abc' })
    expect(bad.exitCode).toBe(2)
    expect(bad.lines.join('\n')).toMatch(/not a Vitest JSON report/)
  })
})

describe('node scripts/checks/targeted-failure.ts', () => {
  const dirs: string[] = []
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))

  it('AC-3144-R7-2: WHEN run on a failing report THEN it prints the report with a real revision and exits 1', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'targeted-failure-')))
    dirs.push(dir)
    const git = (...args: string[]) =>
      spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
        cwd: dir,
        encoding: 'utf8',
      })
    git('init', '-q')
    git('commit', '-q', '--allow-empty', '-m', 'fixture')
    const head = git('rev-parse', '--short=12', 'HEAD').stdout.trim()
    const file = join(dir, 'result.json')
    writeFileSync(
      file,
      JSON.stringify(report('AC-12-2: WHEN x THEN y', framed.replaceAll(ROOT, dir), `${dir}/src/a.test.ts`)),
    )
    const script = fileURLToPath(new URL('./targeted-failure.ts', import.meta.url))
    const r = spawnSync(process.execPath, [script, file], { cwd: dir, encoding: 'utf8' })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain(`revision: ${head} (uncommitted changes)`)
    expect(r.stdout).toContain('check: AC-12-2')
    expect(r.stdout).toContain('first app frame: src/modules/orders/server/orders.service.ts:42:11')
    expect(r.stdout + r.stderr).not.toContain(SECRET)
  })
})
