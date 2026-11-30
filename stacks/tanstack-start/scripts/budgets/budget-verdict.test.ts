import { describe, expect, it } from 'vitest'

import { budgetVerdicts } from './budget-verdict.ts'

const KB = 1024

describe('budgetVerdicts', () => {
  it('passes at or under the budget and fails over it', () => {
    expect(budgetVerdicts([['a', 10 * KB, 10 * KB]])[0]?.ok).toBe(true)
    expect(budgetVerdicts([['a', 10 * KB + 1, 10 * KB]])[0]?.ok).toBe(false)
  })

  it('fails a measurement that is NaN, infinite or negative', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(budgetVerdicts([['a', bad, 10 * KB]])[0]?.ok).toBe(false)
    }
  })

  it('fails a budget that is NaN, zero or negative', () => {
    for (const bad of [Number.NaN, 0, -5, Number.POSITIVE_INFINITY]) {
      expect(budgetVerdicts([['a', 1 * KB, bad]])[0]?.ok).toBe(false)
    }
  })

  it('fails a zero budget even for a zero measurement', () => {
    expect(budgetVerdicts([['a', 0, 0]])[0]?.ok).toBe(false)
  })

  it('fails when nothing was measured', () => {
    expect(budgetVerdicts([]).every((v) => v.ok)).toBe(false)
  })
})
