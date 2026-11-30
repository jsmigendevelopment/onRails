import { describe, expect, it } from 'vitest'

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

it.each([
  ['production', JSON.stringify({ ...cleanListing, 'MIT OR @@@': [] }), clean],
  ['full', clean, JSON.stringify({ ...cleanListing, ISC: [] })],
])('rejects an empty licence group in the %s listing beside a valid group', (_scope, prod, all) => {
  const result = runLicences(prod, all)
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

it('rejects an unknown SPDX identifier beside an allowed OR branch', () => {
  const expression = 'MIT OR MadeUpLicense'
  const listing = JSON.stringify({ [expression]: [{ name: 'compound', versions: ['1.0.0'] }] })
  const result = runLicences(listing)
  expect(result.status, result.output).toBe(1)
  expect(result.output).toContain(`compound@1.0.0: ${expression} (shipped dependency)`)
})

it.each(['MIT OR (@@@)', 'GPL-3.0-only'])(
  'rejects a dev-only exception reporting an unreviewed licence expression %j',
  (expression) => {
    const name = '@img/sharp-libvips-linux-x64'
    const all = JSON.stringify({ ...cleanListing, [expression]: [{ name, versions: ['1.0.0'] }] })
    const result = runLicences(clean, all)
    expect(result.status, result.output).toBe(1)
    expect(result.output).toContain(`${name}@1.0.0: ${expression}`)
  },
)

it('allows dev-only exceptions with their exact reviewed licence expressions', () => {
  const all = JSON.stringify({
    ...cleanListing,
    'LGPL-3.0-or-later': [{ name: '@img/sharp-libvips-linux-x64', versions: ['1.0.0'] }],
    'Apache-2.0 AND LGPL-3.0-or-later': [{ name: '@img/sharp-win32-x64', versions: ['1.0.0'] }],
  })
  const result = runLicences(clean, all)
  expect(result.status, result.output).toBe(0)
  expect(result.output).toContain('Licences OK: 3 packages')
})

// These inputs were refused by the licence command at base 0d35eb18.
const listing = (licence: string, name = 'package') =>
  JSON.stringify({ [licence]: [{ name, versions: ['1.0.0'] }] })
describe('licence command preserves the base refusals', () => {
  const denied = /Licences not on the allow-list/
  const invalidJson = /SyntaxError|invalid JSON/i
  const invalidListing = /TypeError|invalid listing/i
  const cases: [string, RegExp, string, string?][] = [
    ['a disallowed shipped licence', denied, listing('GPL-3.0-only')],
    ['a disallowed dev-only licence', denied, clean, listing('GPL-3.0-only')],
    ['an unrecognised identifier', denied, listing('MadeUpLicense')],
    ['a required disallowed term', denied, listing('MIT AND GPL-3.0-only')],
    ['only disallowed alternatives', denied, listing('GPL-3.0-only OR AGPL-3.0-only')],
    ['an operator adjacent to a group', denied, listing('MIT OR(ISC)')],
    ['a group adjacent to an operator', denied, listing('(MIT)OR ISC')],
    ['tabs around an operator', denied, listing('MIT\tOR\tISC')],
    ['unsupported WITH syntax', denied, listing('MIT WITH Classpath-exception-2.0')],
    ['unsupported + syntax', denied, listing('MIT+')],
    ['an incomplete expression', denied, listing('MIT AND')],
    ['an empty expression', /Licences not on the allow-list|invalid listing/i, listing('')],
    ['invalid JSON', invalidJson, '{'],
    ['JSON prefixed with a BOM', invalidJson, `\uFEFF${clean}`],
    ['a non-array licence group', invalidListing, '{"MIT":{}}'],
    ['a disallowed record with missing versions', invalidListing, '{"GPL-3.0-only":[{"name":"bad"}]}'],
    ['a shipped dev-only exception', /excepted as dev-only/, listing('MIT', '@img/sharp-libvips-linux-x64')],
  ]
  it.each(cases)('still rejects %s', (_name, diagnostic, prod, all) => {
    const result = runLicences(prod, all)
    expect(result.status, result.output).toBe(1)
    expect(result.output).toMatch(diagnostic)
  })
})
