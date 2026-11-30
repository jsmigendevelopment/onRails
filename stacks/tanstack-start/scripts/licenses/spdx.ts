// Evaluates an SPDX licence expression against an allow-list, failing closed: anything this
// parser does not fully understand is not allowed. AND binds tighter than OR; parentheses group.
// `WITH` exceptions, `+`, empty text and stray tokens are refused. Used by `check-licenses.ts`.

function tokens(text: string): string[] {
  return text.match(/\(|\)|[^\s()]+/g) ?? []
}

export function licenceAllowed(expression: string, allowed: ReadonlySet<string>): boolean {
  const list = tokens(expression)
  let at = 0
  // Each parser returns undefined on a syntax error; the whole expression is then refused.
  const operator = (word: string) => list[at]?.toUpperCase() === word
  const or = (): boolean | undefined => {
    let value = and()
    while (value !== undefined && operator('OR')) {
      at++
      const right = and()
      value = right === undefined ? undefined : value || right
    }
    return value
  }
  const and = (): boolean | undefined => {
    let value = term()
    while (value !== undefined && operator('AND')) {
      at++
      const right = term()
      value = right === undefined ? undefined : value && right
    }
    return value
  }
  const term = (): boolean | undefined => {
    const token = list[at]
    if (token === undefined) return undefined
    at++
    if (token === '(') {
      const inner = or()
      if (list[at] !== ')') return undefined
      at++
      return inner
    }
    if (token === ')' || ['AND', 'OR', 'WITH'].includes(token.toUpperCase())) return undefined
    return allowed.has(token)
  }
  const result = or()
  return result === true && at === list.length
}

/** A listing with no packages means the tool saw nothing, which must not read as "all clean". */
export const hasPackages = (listing: Record<string, unknown[]>): boolean =>
  Object.values(listing).some((packages) => packages.length > 0)
