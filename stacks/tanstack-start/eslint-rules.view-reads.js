// Follow the binding in this scope so two components can reuse the same local name.
function definition(source, id) {
  if (id?.type !== 'Identifier') return
  for (let scope = source.getScope(id); scope; scope = scope.upper) {
    const variable = scope.set.get(id.name)
    if (variable) {
      const def = variable.defs[0]
      if (def?.type === 'Variable' || def?.type === 'FunctionName') return def.node
      return
    }
  }
}

// These TypeScript wrappers leave the selected value unchanged at runtime.
const ASSERTIONS = new Set([
  'TSAsExpression',
  'TSTypeAssertion',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
])

function localValue(source, value, memoizers) {
  const seen = new Set()
  while (value && !seen.has(value)) {
    seen.add(value)
    if (ASSERTIONS.has(value.type)) {
      value = value.expression
      continue
    }
    if (value.type === 'CallExpression' && memoizers?.has(callName(value.callee))) {
      value = value.arguments[0]
      continue
    }
    const local = definition(source, value)
    if (local?.type === 'FunctionDeclaration') return local
    if (local?.id?.type !== 'Identifier') break
    value = local.init
  }
  return value
}

// Read from right to left so the last known property wins, even in a nested spread.
function option(source, options, key, seen = new Set()) {
  const object = localValue(source, options)
  if (!object?.properties || seen.has(object)) return
  seen.add(object)
  for (let i = object.properties.length - 1; i >= 0; i--) {
    const prop = object.properties[i]
    if (prop.type === 'SpreadElement') {
      const value = option(source, prop.argument, key, seen)
      if (value) return value
    } else if (prop.type === 'Property') {
      const name = prop.computed ? localValue(source, prop.key)?.value : (prop.key.name ?? prop.key.value)
      if (name === key) return prop.value
    }
  }
}

function isStructuredClone(fn) {
  if (fn?.type === 'Identifier') return fn.name === 'structuredClone'
  return (
    fn?.type === 'MemberExpression' &&
    ['window', 'globalThis'].includes(fn.object.name) &&
    callName(fn) === 'structuredClone'
  )
}

// Copying a query still subscribes to all its fields. Follow the value being copied.
function copiesWholeQuery(source, call, wholeRow, unsafeSelector) {
  const fn = localValue(source, call.callee)
  const args = call.arguments
  if (isStructuredClone(fn)) return wholeRow(args[0])
  if (fn?.type !== 'MemberExpression') return false
  const method = callName(fn)
  if (method === 'assign' && fn.object.name === 'Object') return args.some(wholeRow)
  if (method === 'fromEntries' && fn.object.name === 'Object') {
    const entries = localValue(source, args[0])
    if (entries?.type !== 'CallExpression') return false
    const entriesFn = localValue(source, entries.callee)
    return (
      entriesFn?.type === 'MemberExpression' &&
      entriesFn.object.name === 'Object' &&
      callName(entriesFn) === 'entries' &&
      wholeRow(entries.arguments[0])
    )
  }
  if (method === 'concat') return wholeRow(fn.object) || args.some(wholeRow)
  if (['toSorted', 'toReversed', 'sort', 'reverse'].includes(method)) return wholeRow(fn.object)
  // A mapper selects from one row. Apply the same selector check to its return value.
  if (method === 'map') return wholeRow(fn.object) && unsafeSelector(args[0])
  if (method === 'from' && fn.object.name === 'Array') return wholeRow(args[0]) && unsafeSelector(args[1])
  return method === 'slice' && unboundedSlice(source, args) && wholeRow(fn.object)
}

function unboundedSlice(source, args) {
  const [start, end] = args.map((arg) => localValue(source, arg))
  if (start && start.name !== 'undefined' && start.value !== 0) return false
  return !end || end.name === 'undefined'
}

// Object properties can rename a binding. Arrays and spreads hold the value directly.
function itemValue(item) {
  if (item?.type === 'Property') return item.value
  if (item?.type === 'RestElement' || item?.type === 'SpreadElement') return item.argument
  return item
}

const binding = (pattern) => (pattern?.type === 'AssignmentPattern' ? pattern.left : pattern)

// Only a pattern with a rest binding can put every field of an unknown row back together.
function selectorParts(parameter) {
  const input = binding(parameter)
  if (input?.type === 'Identifier') return [input.name]
  const fields = input?.properties ?? input?.elements
  if (fields?.at(-1)?.type !== 'RestElement') return []
  const parts = fields.map((field) => binding(itemValue(field)))
  return parts.every((part) => part?.type === 'Identifier') ? parts.map((part) => part.name) : []
}

// Count parts in one result only. Separate branches can each select a different subset.
function returnsAllParts(source, value, parts, wholeRow) {
  const items = (value.properties ?? value.elements).map(itemValue)
  if (parts.length > 1) {
    const names = new Set(items.map((item) => localValue(source, item)?.name))
    if (parts.every((name) => names.has(name))) return true
  }
  return items.some(wholeRow)
}

function selectsWholeQuery(source, select, unsafeSelector) {
  if (!select || select.name === 'undefined' || select.type === 'Literal' || isStructuredClone(select))
    return true
  const parts = selectorParts(select.params?.[0])
  if (!parts.length) return false
  const seen = new Set()
  const wholeRow = (node) => {
    const value = localValue(source, node)
    if (!value || seen.has(value)) return false
    seen.add(value)
    if (value.type === 'ConditionalExpression') return wholeRow(value.consequent) || wholeRow(value.alternate)
    // In a guard like note && note.title, a present note cannot be the result on the left.
    if (value.type === 'LogicalExpression')
      return (value.operator !== '&&' && wholeRow(value.left)) || wholeRow(value.right)
    if (value.type === 'SpreadElement') return wholeRow(value.argument)
    if (value.type === 'ObjectExpression' || value.type === 'ArrayExpression')
      return returnsAllParts(source, value, parts, wholeRow)
    if (value.type === 'CallExpression') return copiesWholeQuery(source, value, wholeRow, unsafeSelector)
    return parts.length === 1 && value.type === 'Identifier' && value.name === parts[0]
  }
  return someReturn(source, select.body, wholeRow)
}

function someReturn(source, body, matches) {
  if (body.type !== 'BlockStatement') return matches(body)
  // Follow control flow, stopping before expressions and nested functions with their own returns.
  function visit(node) {
    if (!node) return false
    if (node.type === 'ReturnStatement') return matches(node.argument)
    if (!node.type.endsWith('Statement') && node.type !== 'SwitchCase' && node.type !== 'CatchClause')
      return false
    return source.visitorKeys[node.type].some((key) => {
      const child = node[key]
      return Array.isArray(child) ? child.some(visit) : visit(child)
    })
  }
  return visit(body)
}

// Fold numeric constants only. Never execute calls in a view to determine an interval.
const arithmetic = new Map([
  ['+', (a, b) => a + b],
  ['-', (a, b) => a - b],
  ['*', (a, b) => a * b],
  ['/', (a, b) => a / b],
  ['%', (a, b) => a % b],
  ['**', (a, b) => a ** b],
])

function intervalMs(source, node, cache = new Map()) {
  const value = localValue(source, node)
  if (value?.type === 'Literal') return typeof value.value === 'number' ? value.value : NaN
  if (cache.has(value)) return cache.get(value)
  // A definition can refer back to itself, or be used on both sides of an expression.
  cache.set(value, NaN)
  const compute = arithmetic.get(value?.operator)
  if (!compute) return NaN
  const unary = value.type === 'UnaryExpression'
  const left = unary ? 0 : intervalMs(source, value.left, cache)
  const right = intervalMs(source, unary ? value.argument : value.right, cache)
  const result = compute(left, right)
  cache.set(value, result)
  return result
}

function optionCanReturn(source, node, memoizers, matches) {
  const seen = new Set()
  function visit(node) {
    const value = localValue(source, node, memoizers)
    if (!value || seen.has(value)) return false
    seen.add(value)
    if (value.type === 'ConditionalExpression') return visit(value.consequent) || visit(value.alternate)
    if (value.type === 'LogicalExpression')
      return visit(value.right) || (value.operator !== '&&' && visit(value.left))
    if (value.params) return someReturn(source, value.body, visit)
    return matches(value)
  }
  return visit(node)
}

function forcesRead(source, options, memoizers) {
  if (localValue(source, option(source, options, 'enabled'))?.value === false) return false
  // A static query skips mount and focus refreshes but still schedules a positive polling interval.
  const interval = option(source, options, 'refetchInterval')
  const polling = (value) => {
    const ms = intervalMs(source, value)
    return Number.isFinite(ms) && ms > 0
  }
  if (optionCanReturn(source, interval, memoizers, polling)) return true
  if (localValue(source, option(source, options, 'staleTime'))?.value === 'static') return false
  return ['refetchOnMount', 'refetchOnWindowFocus'].some((key) =>
    optionCanReturn(source, option(source, options, key), memoizers, (mode) => mode.value === 'always'),
  )
}

function subscriptionProblem(source, options, memoizers) {
  if (option(source, options, 'queryFn') || forcesRead(source, options, memoizers)) return 'fetch'
  // A view can choose the selector itself, as well as branch inside a selector.
  const seen = new Set()
  function unsafeSelector(node) {
    const value = localValue(source, node, memoizers)
    if (seen.has(value)) return false
    seen.add(value)
    if (value?.type === 'ConditionalExpression')
      return unsafeSelector(value.consequent) || unsafeSelector(value.alternate)
    if (value?.type === 'LogicalExpression') {
      const left = localValue(source, value.left, memoizers)
      if (left?.name === 'undefined' || left?.type === 'Literal') return unsafeSelector(value.right)
      return unsafeSelector(left) || unsafeSelector(value.right)
    }
    return selectsWholeQuery(source, value, unsafeSelector)
  }
  if (unsafeSelector(option(source, options, 'select'))) return 'select'
}

const callName = (callee) =>
  callee.type === 'MemberExpression' ? (callee.property.name ?? callee.property.value) : callee.name

const PAGE_READS = ['refetch', 'fetchNextPage', 'fetchPreviousPage']
// These callbacks run without user input. Event listeners registered in an effect do not.
const SCHEDULERS = new Set([
  'setTimeout',
  'setInterval',
  'queueMicrotask',
  'requestAnimationFrame',
  'requestIdleCallback',
  'then',
  'catch',
  'finally',
])
// Both the starter and generated modules expose selected data through use<Plural>List.
const LIST_HOOK = /^use[A-Z]\w*List$/

function isGroup(source, node, groups) {
  const call = localValue(source, node)
  return call?.type === 'CallExpression' && groups.has(callName(call.callee))
}

function isQueryResult(source, result, hooks, lists, groups) {
  const query = localValue(source, result)
  if (query?.type === 'MemberExpression' && query.computed) return isGroup(source, query.object, groups)
  const local = definition(source, query)
  if (local?.id?.type === 'ArrayPattern')
    return local.id.elements.some((item) => item?.name === query.name) && isGroup(source, local.init, groups)
  if (query?.type !== 'CallExpression') return false
  const name = callName(query.callee)
  return hooks.has(name) || lists.has(name) || LIST_HOOK.test(name)
}

function refreshesQueries(source, method, filters) {
  // A reset refetches only active queries in the matched set.
  if (method === 'resetQueries')
    return localValue(source, option(source, filters, 'type'))?.value !== 'inactive'
  // Invalidation refetches active queries unless the caller explicitly opts out.
  return (
    method === 'invalidateQueries' &&
    localValue(source, option(source, filters, 'refetchType'))?.value !== 'none'
  )
}

function isQueryRead(source, callee, hooks, lists, groups, filters) {
  if (callee?.type === 'MemberExpression') {
    const method = callName(callee)
    if (PAGE_READS.includes(method)) return isQueryResult(source, callee.object, hooks, lists, groups)
    return refreshesQueries(source, method, filters)
  }

  const local = definition(source, callee)
  const bindsRead = (pattern) => PAGE_READS.some((key) => option(source, pattern, key)?.name === callee.name)
  // Nested destructuring binds the read directly, e.g. const [{ refetch: retry }] = useQueries(...).
  if (local?.id?.type === 'ArrayPattern')
    return local.id.elements.some(bindsRead) && isGroup(source, local.init, groups)
  if (local?.id?.type !== 'ObjectPattern' || !bindsRead(local.id)) return false
  return isQueryResult(source, local.init, hooks, lists, groups)
}

const READS = [
  'usePrefetchQuery',
  'usePrefetchInfiniteQuery',
  'fetch',
  'query',
  'infiniteQuery',
  'fetchQuery',
  'fetchInfiniteQuery',
  'prefetchQuery',
  'prefetchInfiniteQuery',
  'refetchQueries',
  'ensureQueryData',
  'ensureInfiniteQueryData',
]

// A callback may be declared before its effect. Index calls by their nearest enclosing function.
function recordCall(source, calls, node) {
  const caller =
    source
      .getAncestors(node)
      .findLast((n) => n.type.endsWith('FunctionExpression') || n.type === 'FunctionDeclaration') ??
    source.ast
  if (!calls.has(caller)) calls.set(caller, [])
  calls.get(caller).push(node)
  return caller
}

/** Views may observe route data. Starting the read here would delay it until render. */
export const viewReads = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      fetch: 'Start the read in the route loader. Reuse its query options in the view.',
      select: 'Subscribe through a module hook or select just the fields the view renders.',
    },
  },
  create(context) {
    const source = context.sourceCode
    const hooks = new Set(['useQuery', 'useInfiniteQuery', 'useSuspenseQuery', 'useSuspenseInfiniteQuery'])
    const lists = new Set()
    const groups = new Set(['useQueries', 'useSuspenseQueries'])
    const clients = new Set(['useQueryClient'])
    const automaticHooks = new Set(['useEffect', 'useLayoutEffect', 'useMemo'])
    const memoizers = new Set(['useCallback'])
    const automatic = new Set()
    const calls = new Map()
    const reads = new Set(READS)
    return {
      ImportDeclaration(node) {
        if (/\/server\/|\.functions$/.test(node.source.value) && node.importKind !== 'type')
          context.report({ node, messageId: 'fetch' })
        const imports =
          node.source.value === 'react' ? [automaticHooks, memoizers] : [hooks, groups, clients, reads]
        for (const spec of node.specifiers) {
          if (spec.type !== 'ImportSpecifier') continue
          if (LIST_HOOK.test(spec.imported.name)) lists.add(spec.local.name)
          if (!['react', '@tanstack/react-query'].includes(node.source.value)) continue
          for (const names of imports) if (names.has(spec.imported.name)) names.add(spec.local.name)
        }
      },
      CallExpression(node) {
        const name = callName(node.callee)
        if (reads.has(name)) return context.report({ node, messageId: 'fetch' })
        const options = node.arguments[0]
        if (automaticHooks.has(name)) automatic.add(localValue(source, options, memoizers))
        const caller = recordCall(source, calls, node)
        // Query hooks run during render. JSX handlers stay dormant until invoked.
        if (clients.has(name) || groups.has(name) || isQueryResult(source, node, hooks, lists, groups))
          automatic.add(caller)
        if (groups.has(name)) {
          const queries = localValue(source, option(source, options, 'queries'))
          if (queries?.type !== 'ArrayExpression') return context.report({ node, messageId: 'select' })
          for (const query of queries.elements) {
            const messageId = subscriptionProblem(source, query, memoizers)
            if (messageId) context.report({ node: query ?? node, messageId })
          }
        } else if (hooks.has(name)) {
          const messageId = subscriptionProblem(source, options, memoizers)
          if (messageId) context.report({ node, messageId })
        }
      },
      // Visit each render, effect and callback it invokes once, even for recursive functions.
      'Program:exit'() {
        function follow(target, node) {
          const callee = localValue(source, target, memoizers)
          if (calls.has(callee)) automatic.add(callee)
          const filters = target === node.callee ? node.arguments[0] : undefined
          if (isQueryRead(source, callee, hooks, lists, groups, filters))
            context.report({ node, messageId: 'fetch' })
        }
        for (const callback of automatic) {
          for (const node of calls.get(callback) ?? []) {
            follow(node.callee, node)
            const name = callName(node.callee)
            if (SCHEDULERS.has(name)) follow(node.arguments[0], node)
            if (name === 'then') follow(node.arguments[1], node)
          }
        }
      },
    }
  },
}
