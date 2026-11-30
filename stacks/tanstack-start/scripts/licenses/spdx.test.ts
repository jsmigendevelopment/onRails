import { describe, expect, it } from 'vitest'

import { hasPackages, licenceAllowed } from './spdx.ts'

const ok = new Set(['MIT', 'ISC', 'Apache-2.0'])
const check = (expression: string) => licenceAllowed(expression, ok)

describe('licenceAllowed: compound expressions', () => {
  it('needs every AND term allowed', () => {
    expect(check('MIT AND ISC')).toBe(true)
    expect(check('MIT AND GPL-3.0-only')).toBe(false)
  })

  it('needs one OR term allowed', () => {
    expect(check('GPL-3.0-only OR MIT')).toBe(true)
    expect(check('GPL-3.0-only OR AGPL-3.0-only')).toBe(false)
  })

  it('honours parentheses: a disallowed AND term is not rescued by an OR beside it', () => {
    expect(check('GPL-3.0-only AND (MIT OR ISC)')).toBe(false)
    expect(check('(GPL-3.0-only AND MIT) OR ISC')).toBe(true)
    expect(check('MIT AND (GPL-3.0-only OR ISC)')).toBe(true)
  })

  it('binds AND tighter than OR', () => {
    expect(check('GPL-3.0-only AND MIT OR GPL-3.0-only')).toBe(false)
    expect(check('MIT OR GPL-3.0-only AND GPL-3.0-only')).toBe(true)
  })
})

describe('licenceAllowed: odd input is refused', () => {
  it.each([
    '',
    '   ',
    'UNKNOWN',
    'MIT AND',
    'OR MIT',
    'MIT OR OR ISC',
    'MIT ISC',
    '(MIT',
    'MIT)',
    '()',
    'MIT WITH Classpath-exception-2.0',
    'MIT+',
  ])('%j', (expression) => {
    expect(check(expression)).toBe(false)
  })

  it.each(['MIT OR(@@@)', 'MIT OR(GPL-3.0-only)', '(MIT)OR ISC', 'MIT\tOR\tISC'])(
    'preserves the old gate’s refusal of %j',
    (expression) => {
      expect(check(expression)).toBe(false)
    },
  )

  it.each(['MIT OR (MIT+)', 'MIT OR @@@'])('refuses malformed %j beside an allowed branch', (expression) => {
    expect(check(expression)).toBe(false)
  })

  it('rejects deeply nested groups without overflowing the parser stack', () => {
    expect(check('('.repeat(10_000) + 'MIT' + ')'.repeat(10_000))).toBe(false)
  })
})

describe('hasPackages', () => {
  it('is false for an empty listing or one of empty groups', () => {
    expect(hasPackages({})).toBe(false)
    expect(hasPackages({ MIT: [] })).toBe(false)
    expect(hasPackages({ MIT: [{ name: 'a' }] })).toBe(true)
  })
})
