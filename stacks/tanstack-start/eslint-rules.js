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

function localValue(source, value) {
  const seen = new Set()
  while (value?.type === 'Identifier' && !seen.has(value)) {
    seen.add(value)
    const local = definition(source, value)
    if (local?.type === 'FunctionDeclaration') return local
    if (local?.id?.type !== 'Identifier') break
    value = local.init
  }
  return value
}

function selectsWholeQuery(source, select) {
  select = localValue(source, select)
  if (!select || select.name === 'undefined' || select.type === 'Literal') return true
  const param = select.params?.[0]
  // A rest binding still contains the entire row when no fields were taken out.
  const onlyField = param?.properties?.length === 1 ? param.properties[0] : null
  const input = onlyField?.type === 'RestElement' ? onlyField.argument.name : param?.name
  if (!input) return false
  const wholeRow = (value) => {
    if (value?.type === 'ObjectExpression')
      return value.properties.some((prop) =>
        wholeRow(prop.type === 'SpreadElement' ? prop.argument : prop.value),
      )
    return value?.type === 'Identifier' && value.name === input
  }
  if (select.body.type !== 'BlockStatement') return wholeRow(select.body)
  return select.body.body.some(
    (line) => line.type === 'ReturnStatement' && wholeRow(localValue(source, line.argument)),
  )
}

function subscriptionProblem(source, options) {
  if (option(options, 'queryFn')) return 'fetch'
  if (selectsWholeQuery(source, option(options, 'select'))) return 'select'
}

const callName = (callee) =>
  callee.type === 'MemberExpression' ? (callee.property.name ?? callee.property.value) : callee.name

function refetchInEffect(source, node, hooks, effects) {
  // A button can retry a failed load. Only check calls made by the effect itself.
  const callback = source.getAncestors(node).findLast((n) => n.type.endsWith('FunctionExpression'))
  const effect = callback?.parent
  if (effect?.type !== 'CallExpression' || effect.arguments[0] !== callback) return false
  if (!effects.has(callName(effect.callee))) return false

  const callee = localValue(source, node.callee)
  let result
  if (callee?.type === 'MemberExpression' && callName(callee) === 'refetch') {
    result = callee.object
  } else {
    const local = definition(source, callee)
    if (local?.id?.type !== 'ObjectPattern' || option(local.id, 'refetch')?.name !== callee.name) return false
    result = local.init
  }
  const query = localValue(source, result)
  return query?.type === 'CallExpression' && hooks.has(callName(query.callee))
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
    const groups = new Set(['useQueries', 'useSuspenseQueries'])
    const effects = new Set(['useEffect', 'useLayoutEffect'])
    const reads = new Set([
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
    ])
    return {
      ImportDeclaration(node) {
        if (/\/server\/|\.functions$/.test(node.source.value) && node.importKind !== 'type')
          context.report({ node, messageId: 'fetch' })
        const imports = node.source.value === 'react' ? [effects] : [hooks, groups, reads]
        if (!['react', '@tanstack/react-query'].includes(node.source.value)) return
        for (const spec of node.specifiers) {
          if (spec.type !== 'ImportSpecifier') continue
          for (const names of imports) if (names.has(spec.imported.name)) names.add(spec.local.name)
        }
      },
      CallExpression(node) {
        const name = callName(node.callee)
        if (reads.has(name) || refetchInEffect(context.sourceCode, node, hooks, effects))
          return context.report({ node, messageId: 'fetch' })
        const options = node.arguments[0]
        if (groups.has(name)) {
          const queries = option(options, 'queries')
          if (queries?.type !== 'ArrayExpression') return context.report({ node, messageId: 'select' })
          for (const query of queries.elements) {
            const messageId = subscriptionProblem(context.sourceCode, query)
            if (messageId) context.report({ node: query ?? node, messageId })
          }
        } else if (hooks.has(name)) {
          const messageId = subscriptionProblem(context.sourceCode, options)
          if (messageId) context.report({ node, messageId })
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
