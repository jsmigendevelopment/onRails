// The app's own lint rules, for what no maintained plugin checks the way the code style wants.
// Each is small; its test is a deliberate violation in a scratch copy (see the stack skill).

const ISSUE = /\(#\d+\)/
const WARNING_WORD = /\b(TODO|FIXME|XXX|HACK)\b(?!\(#\d+\))/

/** Every warning comment names its issue, as in `TODO(#42): ...`. Without one, nobody tracks it. */
const todoNeedsIssue = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Require an issue number on every TODO, FIXME, XXX and HACK comment' },
    schema: [],
    messages: { bare: '{{word}} needs an issue number: {{word}}(#123): what and why.' },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const match = WARNING_WORD.exec(comment.value)
          if (match) context.report({ loc: comment.loc, messageId: 'bare', data: { word: match[1] } })
        }
      },
    }
  },
}

/**
 * An exception to a lint rule is a decision: `// eslint-disable-next-line <rule> -- <reason> (#123)`.
 * The plugin's require-description checks the reason exists; this checks it names an issue.
 */
const exceptionNeedsIssue = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Require a reason and an issue number on every eslint-disable comment' },
    schema: [],
    messages: { bare: 'Say why and link the issue: eslint-disable-next-line <rule> -- <reason> (#123).' },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const text = comment.value.trim()
          if (!/^eslint-disable/.test(text)) continue
          const reason = text.split(/\s--\s/)[1] ?? ''
          if (!ISSUE.test(reason)) context.report({ loc: comment.loc, messageId: 'bare' })
        }
      },
    }
  },
}

/**
 * Routes render fully on the server by default (`ssr: true`, which is never written out). A route
 * that sets `ssr: false`, `'data-only'` or a function says why in a comment right above it.
 */
const ssrNeedsReason = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Require a reason comment on every route ssr option other than the default' },
    schema: [],
    messages: {
      redundant: '`ssr: true` is the default. Leave it out.',
      bare: 'Say why this route is not fully server-rendered, in a comment above `ssr:`.',
    },
  },
  create(context) {
    return {
      'Property[key.name="ssr"]'(node) {
        if (node.parent.type !== 'ObjectExpression' || node.parent.parent.type !== 'CallExpression') return
        if (node.value.type === 'Literal' && node.value.value === true)
          return context.report({ node, messageId: 'redundant' })
        if (context.sourceCode.getCommentsBefore(node).length === 0)
          context.report({ node, messageId: 'bare' })
      },
    }
  },
}

const option = (options, key) =>
  options?.properties?.find((p) => (p.key?.name ?? p.key?.value) === key)?.value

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

function selectsWholeQuery(source, select) {
  if (!select || select.name === 'undefined' || select.type === 'Literal') return true
  const param = select.params?.[0]
  // A rest binding still contains the entire row when no fields were taken out.
  const onlyField = param?.properties?.length === 1 ? param.properties[0] : null
  const input = onlyField?.type === 'RestElement' ? onlyField.argument.name : param?.name
  if (!input) return false
  const seen = new Set()
  const wholeRow = (node) => {
    const value = localValue(source, node)
    if (!value || seen.has(value)) return false
    seen.add(value)
    if (value.type === 'ConditionalExpression') return wholeRow(value.consequent) || wholeRow(value.alternate)
    // In a guard like note && note.title, a present note cannot be the result on the left.
    if (value.type === 'LogicalExpression')
      return (value.operator !== '&&' && wholeRow(value.left)) || wholeRow(value.right)
    if (value.type === 'ArrayExpression') return value.elements.some(wholeRow)
    if (value.type === 'SpreadElement') return wholeRow(value.argument)
    if (value.type === 'ObjectExpression')
      return value.properties.some((prop) => wholeRow(prop.type === 'SpreadElement' ? prop : prop.value))
    return value.type === 'Identifier' && value.name === input
  }
  if (select.body.type !== 'BlockStatement') return wholeRow(select.body)
  // Follow control flow, stopping before expressions and nested functions with their own returns.
  function returnsWholeRow(node) {
    if (!node) return false
    if (node.type === 'ReturnStatement') return wholeRow(node.argument)
    if (!node.type.endsWith('Statement') && node.type !== 'SwitchCase' && node.type !== 'CatchClause')
      return false
    return source.visitorKeys[node.type].some((key) => {
      const child = node[key]
      return Array.isArray(child) ? child.some(returnsWholeRow) : returnsWholeRow(child)
    })
  }
  return returnsWholeRow(select.body)
}

function subscriptionProblem(source, options, memoizers) {
  if (option(options, 'queryFn')) return 'fetch'
  if (selectsWholeQuery(source, localValue(source, option(options, 'select'), memoizers))) return 'select'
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

function isQueryRead(source, callee, hooks, lists) {
  let result
  if (callee?.type === 'MemberExpression' && PAGE_READS.includes(callName(callee))) {
    result = callee.object
  } else {
    const local = definition(source, callee)
    if (local?.id?.type !== 'ObjectPattern') return false
    if (!PAGE_READS.some((key) => option(local.id, key)?.name === callee.name)) return false
    result = local.init
  }
  const query = localValue(source, result)
  if (query?.type !== 'CallExpression') return false
  const name = callName(query.callee)
  return hooks.has(name) || lists.has(name) || LIST_HOOK.test(name)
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
  const caller = source
    .getAncestors(node)
    .findLast((n) => n.type.endsWith('FunctionExpression') || n.type === 'FunctionDeclaration')
  if (!caller) return
  if (!calls.has(caller)) calls.set(caller, [])
  calls.get(caller).push(node)
}

// Views may observe route data. Starting the read here would delay it until render.
const viewReads = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      fetch: 'Start the read in the route loader. Reuse its query options in the view.',
      select: 'Subscribe through a module hook or select just the fields the view renders.',
    },
  },
  create(context) {
    const hooks = new Set(['useQuery', 'useInfiniteQuery', 'useSuspenseQuery', 'useSuspenseInfiniteQuery'])
    const lists = new Set()
    const groups = new Set(['useQueries', 'useSuspenseQueries'])
    const effects = new Set(['useEffect', 'useLayoutEffect'])
    const memoizers = new Set(['useCallback'])
    const effectCallbacks = new Set()
    const calls = new Map()
    const reads = new Set(READS)
    return {
      ImportDeclaration(node) {
        if (/\/server\/|\.functions$/.test(node.source.value) && node.importKind !== 'type')
          context.report({ node, messageId: 'fetch' })
        const imports = node.source.value === 'react' ? [effects, memoizers] : [hooks, groups, reads]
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
        if (effects.has(name)) effectCallbacks.add(localValue(context.sourceCode, options, memoizers))
        recordCall(context.sourceCode, calls, node)
        if (groups.has(name)) {
          const queries = option(options, 'queries')
          if (queries?.type !== 'ArrayExpression') return context.report({ node, messageId: 'select' })
          for (const query of queries.elements) {
            const messageId = subscriptionProblem(context.sourceCode, query, memoizers)
            if (messageId) context.report({ node: query ?? node, messageId })
          }
        } else if (hooks.has(name)) {
          const messageId = subscriptionProblem(context.sourceCode, options, memoizers)
          if (messageId) context.report({ node, messageId })
        }
      },
      // The Set visits each effect and the callbacks it starts once, even for recursive functions.
      'Program:exit'() {
        function follow(target, node) {
          const callee = localValue(context.sourceCode, target, memoizers)
          if (calls.has(callee)) effectCallbacks.add(callee)
          if (isQueryRead(context.sourceCode, callee, hooks, lists))
            context.report({ node, messageId: 'fetch' })
        }
        for (const callback of effectCallbacks) {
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

// Config pieces for eslint.config.js, kept here so that file stays readable.

// Links and navigation stay type-safe: the router checks `to` against the route tree, and
// `params` and `search` against each route's schemas. A raw `<a href="/...">` or a path built
// from a string skips all three, so a renamed route breaks at runtime instead of in typecheck.
const BUILT_PATH = 'TemplateLiteral[expressions.length>0], BinaryExpression[operator="+"]'
export const routing = [
  {
    selector:
      'JSXOpeningElement[name.name="a"] > JSXAttribute[name.name="href"]:matches([value.value=/^\\//], [value.expression.value=/^\\//], [value.expression.type="TemplateLiteral"][value.expression.quasis.0.value.raw=/^\\//])',
    message: 'An internal link: use <Link to="/path"> from @tanstack/react-router, not <a href>.',
  },
  {
    selector: `:matches(Property[key.name="to"], JSXAttribute[name.name="to"] > JSXExpressionContainer) > :matches(${BUILT_PATH})`,
    message: 'A path built from a string: pass `to="/notes/$noteId"` with `params={{ noteId }}` instead.',
  },
  {
    selector: `CallExpression:matches([callee.name="navigate"], [callee.property.name="navigate"]) > :matches(Literal, ${BUILT_PATH}).arguments`,
    message: 'Navigate with an object: navigate({ to: "/path", params, search }), never a string.',
  },
]
/** For Zustand stores: server data and its types stay in TanStack Query (the module hooks). */
export const storeImports = {
  regex:
    '^@tanstack/(react-)?query|/hooks/|^\\.\\./hooks|/server/|^\\.\\./server|^@/server|(^|/)types$|\\.functions$',
  message:
    'A store holds client-only state. Server data and its types stay in TanStack Query (the module hooks).',
}

export default {
  meta: { name: 'local' },
  rules: {
    'todo-needs-issue': todoNeedsIssue,
    'exception-needs-issue': exceptionNeedsIssue,
    'view-reads': viewReads,
    'ssr-needs-reason': ssrNeedsReason,
  },
}
