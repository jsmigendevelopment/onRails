// Evaluates an SPDX licence expression against an allow-list, failing closed: anything this
// parser does not fully understand is not allowed. AND binds tighter than OR; parentheses group.
// `WITH` exceptions, `+`, empty text and stray tokens are refused. Used by `check-licenses.ts`.

const OPERATOR = /^(?:AND|OR)$/i
const LICENCE_ID = /^[A-Za-z0-9][A-Za-z0-9.-]*$/
const MAX_GROUP_DEPTH = 64
// Known terms outside the allow-list from the pack's SPDX fixtures and reviewed dev exceptions.
const KNOWN_DISALLOWED = new Set(['GPL-3.0-only', 'AGPL-3.0-only', 'LGPL-3.0-or-later'])

/** Reports whether a parsed expression is allowed, with undefined for unsupported expressions. */
export function licenceVerdict(expression: string, allowed: ReadonlySet<string>): boolean | undefined {
  const list = expression.match(/\(|\)|[^\s()]+/g) ?? []
  // The old gate only recognized operators with literal spaces after stripping parentheses.
  const oldOperators = expression.replace(/[()]/g, '').match(/ (?:AND|OR) /gi) ?? []
  if (oldOperators.length !== list.filter((token) => OPERATOR.test(token)).length) return undefined
  // An allowed OR branch may not hide malformed terms or unsupported SPDX syntax.
  const valid = list.every(
    (token) => token === '(' || token === ')' || (LICENCE_ID.test(token) && token.toUpperCase() !== 'WITH'),
  )
  if (!valid) return undefined
  let at = 0
  // Each parser returns undefined on a syntax error; the whole expression is then refused.
  const operator = (word: string) => list[at]?.toUpperCase() === word
  const or = (depth: number): boolean | undefined => {
    let value = and(depth)
    while (value !== undefined && operator('OR')) {
      at++
      const right = and(depth)
      value = right === undefined ? undefined : value || right
    }
    return value
  }
  const and = (depth: number): boolean | undefined => {
    let value = term(depth)
    while (value !== undefined && operator('AND')) {
      at++
      const right = term(depth)
      value = right === undefined ? undefined : value && right
    }
    return value
  }
  const term = (depth: number): boolean | undefined => {
    const token = list[at]
    if (token === undefined) return undefined
    at++
    if (token === '(') {
      if (depth >= MAX_GROUP_DEPTH) return undefined
      const inner = or(depth + 1)
      if (list[at] !== ')') return undefined
      at++
      return inner
    }
    if (token === ')' || OPERATOR.test(token)) return undefined
    if (allowed.has(token)) return true
    return KNOWN_DISALLOWED.has(token) ? false : undefined
  }
  const result = or(0)
  return at === list.length ? result : undefined
}

/** Checks a compound licence expression using the pack's allow-list. */
export const licenceAllowed = (expression: string, allowed: ReadonlySet<string>): boolean =>
  licenceVerdict(expression, allowed) === true

/** A listing with no packages means the tool saw nothing, which must not read as "all clean". */
export const hasPackages = (listing: Record<string, unknown[]>): boolean =>
  Object.values(listing).some((packages) => packages.length > 0)
