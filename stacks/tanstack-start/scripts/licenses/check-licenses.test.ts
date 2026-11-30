import { expect, it } from 'vitest'

import { runCheckFixture } from '../checks/run-check-fixture.ts'

const command = new URL('../check-licenses.ts', import.meta.url)
const cleanListing = { MIT: [{ name: 'clean', versions: ['1.0.0'] }] }
const clean = JSON.stringify(cleanListing)

function runLicences(prod: string | Buffer, all = prod) {
  const preload = `
    import childProcess from 'node:child_process'
    import { syncBuiltinESMExports } from 'node:module'
    childProcess.execFileSync = (file, args, options) => {
      const prod = args.at(-1) === '--prod'
      const expected = prod ? 'licenses list --json --prod' : 'licenses list --json'
      if (file !== 'pnpm' || args.join(' ') !== expected) throw new Error('Unexpected command')
      const bytes = Buffer.from(prod ? '${Buffer.from(prod).toString('base64')}' : '${Buffer.from(all).toString('base64')}', 'base64')
      return options.encoding ? bytes.toString(options.encoding) : bytes
    }
    syncBuiltinESMExports()
  `
  return runCheckFixture(command, preload)
}

it('passes complete pnpm records with allowed licences', () => {
  const result = runLicences(clean)
  expect(result.status, result.output).toBe(0)
  expect(result.output).toContain('Licences OK: 1 packages')
})

it.each([
  ['missing package fields', '{"MIT":[{}]}'],
  ['array at the top level', '[[],[]]'],
  ['non-array group beside a valid group', '{"MIT":[{"name":"clean","versions":["1.0.0"]}],"ISC":{}}'],
  ['blank package name', '{"MIT":[{"name":" ","versions":["1.0.0"]}]}'],
  ['empty versions', '{"MIT":[{"name":"clean","versions":[]}]}'],
  ['non-string version', '{"MIT":[{"name":"clean","versions":[1]}]}'],
])('rejects pnpm output with %s', (_case, listing) => {
  const result = runLicences(listing)
  expect(result.status, result.output).toBe(1)
  expect(result.output).toMatch(/pnpm licenses list.*invalid listing/i)
})

it('rejects invalid UTF-8 in the full pnpm listing', () => {
  const invalidUtf8 = Buffer.concat([
    Buffer.from('{"MIT":[{"name":"'),
    Buffer.from([0xff]),
    Buffer.from('","versions":["1.0.0"]}]}'),
  ])
  const result = runLicences(clean, invalidUtf8)
  expect(result.status, result.output).toBe(1)
  expect(result.output).toMatch(/pnpm licenses list.*UTF-8/i)
})

it('rejects a dev-only constructor package with a disallowed licence', () => {
  const all = JSON.stringify({
    ...cleanListing,
    'GPL-3.0-only': [{ name: 'constructor', versions: ['1.0.0'] }],
  })
  const result = runLicences(clean, all)
  expect(result.status, result.output).toBe(1)
  expect(result.output).toContain('constructor@1.0.0: GPL-3.0-only')
})

it('rejects a shipped compound licence with a required disallowed term', () => {
  const expression = 'GPL-3.0-only AND (MIT OR ISC)'
  const listing = JSON.stringify({ [expression]: [{ name: 'compound', versions: ['1.0.0'] }] })
  const result = runLicences(listing)
  expect(result.status, result.output).toBe(1)
  expect(result.output).toContain(`compound@1.0.0: ${expression} (shipped dependency)`)
})

it('rejects a shipped malformed term beside an allowed OR branch', () => {
  const expression = 'MIT OR(@@@)'
  const listing = JSON.stringify({ [expression]: [{ name: 'compound', versions: ['1.0.0'] }] })
  const result = runLicences(listing)
  expect(result.status, result.output).toBe(1)
  expect(result.output).toContain(`compound@1.0.0: ${expression} (shipped dependency)`)
})
