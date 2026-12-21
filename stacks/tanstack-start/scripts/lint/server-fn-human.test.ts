import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { cases } from './server-fn-protection.fixtures.ts'
import { expected, run } from './server-fn-protection.run.ts'

// #3630 slice 2, AC-2: when withHumanCheck is in the middleware, asHuman(context.human, ...) must be
// on the handler's only return path. The fixtures cover an ignored result, the wrong context (another
// field, and a nested callback's own `context`), a conditional return and an early return.
const results = await run()
const want = expected()

describe('AC-3630-2: a human check that is declared but not enforced fails lint', () => {
  for (const c of cases.filter((f) => f.group === 'human')) {
    it(c.name, () => {
      expect(results.find((r) => r.name === c.name)).toEqual(want.find((r) => r.name === c.name))
    })
  }

  it('covers middleware-only enforcement, an ignored result, the wrong context and both bypassing returns', () => {
    const failing = cases.filter((c) => c.group === 'human' && c.fails.length).map((c) => c.name)
    for (const kind of [
      'middleware only',
      'result ignored',
      'wrong context',
      "nested callback's own context",
      'conditional return',
      'early return',
    ])
      expect(
        failing.some((n) => n.includes(kind)),
        kind,
      ).toBe(true)
  })

  it('the create-note fixture that passes is the chain the pack ships', () => {
    const shipped = readFileSync('src/modules/notes/server/notes.functions.ts', 'utf8')
    const chain = '.middleware([withActor, withHumanCheck])'
    const guard =
      'asActor(context.actor, (actor) => asHuman(context.human, () => notesApi().create(actor, data)))'
    expect(shipped).toContain(chain)
    expect(shipped).toContain(guard)
    const fixture = cases.find((c) => c.name === 'human: the shipped create-note chain passes')!
    expect(fixture.code).toContain(chain)
    expect(fixture.code).toContain(guard)
    expect(results.find((r) => r.name === fixture.name)?.reports).toEqual([])
  })
})
