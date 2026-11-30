// The pass or fail of each bundle budget, failing closed: a measurement or a budget that is not
// a real, finite number of bytes fails (NaN compares false with everything, so it is refused by
// name, not left to a `<=`). Used by `check-budgets.ts`.

export interface Verdict {
  label: string
  ok: boolean
  reason?: string
}

const isBytes = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0

export function budgetVerdicts(checks: ReadonlyArray<readonly [string, number, number]>): Verdict[] {
  if (checks.length === 0) return [{ label: 'budgets', ok: false, reason: 'no measurements were taken' }]
  return checks.map(([label, actual, budget]) => {
    if (!isBytes(actual)) return { label, ok: false, reason: `measurement is not a number of bytes (${String(actual)})` }
    if (!isBytes(budget) || budget === 0)
      return { label, ok: false, reason: `budget is not a positive number of bytes (${String(budget)})` }
    return { label, ok: actual <= budget }
  })
}
