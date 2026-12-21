import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { hasPackages, licenceAllowed, licenceVerdict } from './spdx.ts'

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

type Policy = { allowed: string[]; denied: string[] }
type Vectors = {
  policies: Record<'a' | 'b', Policy>
  cases: { id: string; expression: string; a: boolean | null; b: boolean | null }[]
}
const vectors = JSON.parse(readFileSync(new URL('./spdx-vectors.json', import.meta.url), 'utf8')) as Vectors
const policy = (name: 'a' | 'b') => ({
  allowed: new Set(vectors.policies[name].allowed),
  denied: new Set(vectors.policies[name].denied),
})

describe('AC-3: two allow-lists over one portable corpus', () => {
  const a = policy('a')
  const b = policy('b')

  it.each(vectors.cases)('$id: $expression', ({ expression, ...want }) => {
    for (const [name, p] of [
      ['a', a],
      ['b', b],
    ] as const) {
      expect(licenceVerdict(expression, p.allowed, p.denied) ?? null, `policy ${name}`).toBe(want[name])
      expect(licenceAllowed(expression, p.allowed, p.denied), `policy ${name}`).toBe(want[name] === true)
    }
  })

  it('WHEN two different allow-lists evaluate the same expression corpus THEN grouping and operator precedence are consistent, malformed expressions fail closed and local exceptions remain confined to their caller', () => {
    // Swapping the lists flips every well-formed verdict whose terms are all known; refusals stay refusals.
    const swapped = { allowed: a.denied, denied: a.allowed }
    for (const { expression, a: want } of vectors.cases) {
      const flipped = licenceVerdict(expression, swapped.allowed, swapped.denied) ?? null
      if (want === null) expect(flipped, expression).toBeNull()
    }
    expect(licenceVerdict('MIT AND ISC', swapped.allowed, swapped.denied)).toBe(false)
    expect(licenceVerdict('GPL-3.0-only OR Apache-2.0', swapped.allowed, swapped.denied)).toBe(true)
    // A caller's own denied set replaces the default: a term only the pack's checker excepts (sharp's
    // LGPL binary) is unknown to another caller, so its exception can never apply there.
    for (const p of [a, b]) {
      expect(licenceVerdict('LGPL-3.0-or-later', p.allowed, p.denied)).toBeUndefined()
      expect(licenceVerdict('Apache-2.0 AND LGPL-3.0-or-later', p.allowed, p.denied)).not.toBe(true)
    }
    // No built-in allow-list: with empty policies nothing is allowed.
    for (const id of ['MIT', 'ISC', 'Apache-2.0', 'BSD-3-Clause', 'GPL-3.0-only'])
      expect(licenceVerdict(id, new Set(), new Set())).toBeUndefined()
  })
})
