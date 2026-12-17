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

// Route loaders start the read. A view can observe the cached result through a selector.
const readHooks = /^use(?:Suspense)?(?:Infinite)?Quer(?:y|ies)$/
const startsRead =
  /^(?:fetch|query|infiniteQuery|(?:usePrefetch|fetch|prefetch)(?:Infinite)?Query|ensure(?:Infinite)?QueryData|refetchQueries)$/
const automaticReadOptions = [
  'refetchOnMount',
  'refetchOnWindowFocus',
  'refetchOnReconnect',
  'retryOnMount',
  'refetchInterval',
]
const propertyName = (key) => key?.name ?? key?.value

function writesSelector(reference) {
  if (reference.isWrite()) return !reference.init
  const member = reference.identifier.parent
  if (member.type !== 'MemberExpression' || member.object !== reference.identifier) return false
  const dynamic = member.computed && member.property.type !== 'Literal'
  if (!dynamic && propertyName(member.property) !== 'select') return false
  const parent = member.parent
  return (
    (parent.type === 'AssignmentExpression' && parent.left === member) ||
    parent.type === 'UpdateExpression' ||
    (parent.type === 'UnaryExpression' && parent.operator === 'delete')
  )
}

// Resolve local options and named selectors, including shorthand { select }.
function resolveLocal(source, node, checkSelectorWrites = false) {
  if (node?.type !== 'Identifier') return node
  for (let scope = source.getScope(node); scope; scope = scope.upper) {
    const variable = scope.set.get(node.name)
    const def = variable?.defs[0]
    if (!def) continue
    // The initializer is insufficient once a write can replace the selector.
    if (checkSelectorWrites && variable.references.some(writesSelector)) return null
    return def.node.init ?? def.node
  }
  return node
}

function resolveOptions(source, node, name) {
  const options = resolveLocal(source, node, name === 'select')
  if (options?.type !== 'CallExpression') return options

  const { callee } = options
  const member = callee.type === 'MemberExpression'
  const specifier = resolveLocal(source, member ? callee.object : callee)
  if (specifier?.parent?.source?.value !== '@tanstack/react-query') return options
  if (
    member &&
    (specifier.type !== 'ImportNamespaceSpecifier' || (callee.computed && callee.property.type !== 'Literal'))
  )
    return options

  // TanStack's options helpers return their argument unchanged.
  const helper = propertyName(member ? callee.property : specifier.imported)
  if (helper === 'queryOptions' || helper === 'infiniteQueryOptions') {
    return resolveLocal(source, options.arguments[0], name === 'select')
  }
  return options
}

// An opaque spread may replace an earlier selection. Known fetch options still count.
function option(source, node, name, visited = new Set()) {
  const object = resolveOptions(source, node, name)
  if (object?.type !== 'ObjectExpression' || visited.has(object)) {
    return name === 'select' || name === 'queries' ? null : undefined
  }
  const ancestors = new Set(visited).add(object)
  for (const entry of object.properties.toReversed()) {
    if (propertyName(entry.key) === name) {
      // An accessor's function is not the value it provides to TanStack Query.
      return name === 'select' && entry.kind !== 'init' ? null : entry.value
    }
    if (entry.type === 'SpreadElement') {
      const value = option(source, entry.argument, name, ancestors)
      if (value !== undefined) return value
    }
  }
}

function enablesAutomaticRead(source, query, name) {
  const value = resolveLocal(source, option(source, query, name))
  if (!value || value.name === 'undefined') return false
  if (value.type !== 'Literal') return true
  return value.value !== false && !(name === 'refetchInterval' && value.value === 0)
}

function includesWholeInput(value, input) {
  if (value?.type === 'Identifier') return value.name === input
  if (value?.type === 'ObjectExpression')
    return value.properties.some((entry) => includesWholeInput(entry, input))
  if (value?.type === 'ArrayExpression')
    return value.elements.some((entry) => includesWholeInput(entry, input))
  if (value?.type === 'SpreadElement') return includesWholeInput(value.argument, input)
  if (value?.type === 'Property') return includesWholeInput(value.value, input)
  return false
}

function hasSelector(source, options) {
  const select = resolveLocal(source, option(source, options, 'select'))
  if (!select || select.type === 'Literal' || select.name === 'undefined') return false
  const input = select.params?.[0]
  if (input?.type !== 'Identifier') return true
  return select.body.type === 'BlockStatement'
    ? !select.body.body.some(
        (line) => line.type === 'ReturnStatement' && includesWholeInput(line.argument, input.name),
      )
    : !includesWholeInput(select.body, input.name)
}

const viewQuery = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      fetch: 'Start the read in the route loader. Subscribe to the preloaded query in the view.',
      select: 'Select only the fields the view uses with select, or use a module hook that does.',
    },
  },
  create(context) {
    const source = context.sourceCode
    const aliases = new Map()
    const server = new Set()
    return {
      ImportDeclaration(node) {
        for (const spec of node.specifiers) {
          if (node.source.value === '@tanstack/react-query' && spec.imported)
            aliases.set(spec.local.name, propertyName(spec.imported))
          if (/\.functions(?:\.ts)?$/.test(node.source.value)) server.add(spec.local.name)
        }
      },
      CallExpression(node) {
        const { callee } = node
        const name = aliases.get(callee.name) ?? callee.name ?? propertyName(callee.property)
        const report = (messageId) => context.report({ node, messageId })
        if (startsRead.test(name) || server.has(callee.name ?? callee.object?.name)) return report('fetch')
        if (!readHooks.test(name)) return
        const options = node.arguments[0]
        const queries = name.endsWith('Queries')
          ? resolveLocal(source, option(source, resolveLocal(source, options), 'queries'))?.elements
          : [options]
        if (!queries) return report('select')
        for (const entry of queries) {
          const query = resolveLocal(source, resolveLocal(source, entry))
          if (
            option(source, query, 'queryFn') ||
            automaticReadOptions.some((optionName) => enablesAutomaticRead(source, query, optionName))
          )
            return report('fetch')
          const selectorOptions = resolveLocal(source, entry, true)
          if (!hasSelector(source, resolveLocal(source, selectorOptions, true))) return report('select')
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
    'view-query': viewQuery,
    'ssr-needs-reason': ssrNeedsReason,
  },
}
