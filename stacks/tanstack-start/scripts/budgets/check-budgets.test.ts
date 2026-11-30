import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { runCheckFixture } from '../checks/run-check-fixture.ts'

const command = new URL('./check-budgets.ts', import.meta.url)
const entry = '<script type="module" src="/assets/entry.js"></script>'

function runBudgets({
  stylesheet = false,
  status = 200,
  gzip,
}: {
  stylesheet?: boolean
  status?: number
  gzip?: number
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'budget-build-'))
  try {
    const assets = join(dir, 'dist', 'client', 'assets')
    mkdirSync(assets, { recursive: true })
    for (const file of ['entry.js', 'clerk-chunk.js', 'toaster-chunk.js', 'field-error-chunk.js']) {
      writeFileSync(join(assets, file), 'export const loaded = true')
    }
    if (stylesheet) {
      const noise = Array.from({ length: 512 }, (_, i) =>
        createHash('sha256').update(String(i)).digest('hex'),
      ).join('')
      writeFileSync(join(assets, 'large.css'), `/* ${noise} */`)
    }

    const html = entry + (stylesheet ? "<link rel='stylesheet' href='/assets/large.css'>" : '')
    const preload = `
      import zlib from 'node:zlib'
      import { syncBuiltinESMExports } from 'node:module'
      globalThis.fetch = async (url) => new Response(${JSON.stringify(html)}, {
        status: new URL(url).pathname === '/notes' ? ${status} : 200,
      })
      ${gzip === undefined ? '' : `zlib.gzipSync = () => ({ byteLength: ${gzip} }); syncBuiltinESMExports()`}
    `
    return runCheckFixture(command, preload, dir, ['--url=http://localhost'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

it('passes a complete build with responding routes and small assets', () => {
  const result = runBudgets()
  expect(result.status, result.output).toBe(0)
  expect(result.output).toMatch(/ok\s+\/ initial JS/)
})

it('rejects a route returning HTTP 503 with a recognized module entry', () => {
  const result = runBudgets({ status: 503 })
  expect(result.status, result.output).toBe(1)
  expect(result.output).toContain('/notes: HTTP 503')
})

it('fails the CSS budget for a single-quoted stylesheet link', () => {
  const result = runBudgets({ stylesheet: true })
  expect(result.status, result.output).toBe(1)
  expect(result.output).toContain('FAIL / CSS')
})

it.each([Number.NaN, -1])('rejects a gzip byte count of %s', (gzip) => {
  const result = runBudgets({ gzip })
  expect(result.status, result.output).toBe(1)
  expect(result.output).toContain(`FAIL / initial JS: measurement is not a number of bytes (${gzip})`)
})
