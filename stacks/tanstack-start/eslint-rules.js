// The app's own lint rules, for what no maintained plugin checks the way the code style wants.
// Each is small; its test is a deliberate violation in a scratch copy (see the stack skill).

import { notFoundNeedsComponent } from './eslint-rules.not-found.js'
import { paramsNeedParse } from './eslint-rules.params-parse.js'
import { serverFnProtection } from './eslint-rules.server-fn-protection.js'
import { serverFnValidatorPassThrough } from './eslint-rules.server-fn-validator.js'
import { startErrorAdapter } from './eslint-rules.start-adapters.js'
import { startNoAutoCodeSplitting } from './eslint-rules.start-config.js'
import { viewReads } from './eslint-rules.view-reads.js'
import { zodJitless } from './eslint-rules.zod-jitless.js'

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

const keyName = (property) => (property.computed ? undefined : (property.key.name ?? property.key.value))

const BROWSER_ONLY = new Set([false, 'data-only'])

/**
 * The stack skill's SSR rule: the server renders the pending component in place of a route that
 * sets `ssr: false` or `'data-only'`, so such a route gives one. Only a literal value in a plain
 * options object is checked: a function, a variable or a spread may set it elsewhere.
 */
const ssrNeedsPendingComponent = {
  meta: {
    type: 'problem',
    docs: { description: 'Require a pendingComponent on every route with ssr: false or data-only' },
    schema: [],
    messages: {
      missing:
        'The server renders the pending component in place of this route. Add `pendingComponent:` with a skeleton in the page’s shape.',
    },
  },
  create(context) {
    return {
      'Property[key.name="ssr"]'(node) {
        const options = node.parent
        if (options.type !== 'ObjectExpression' || options.parent.type !== 'CallExpression') return
        if (node.value.type !== 'Literal' || !BROWSER_ONLY.has(node.value.value)) return
        if (options.properties.some((p) => p.type !== 'Property' || keyName(p) === 'pendingComponent')) return
        context.report({ node, messageId: 'missing' })
      },
    }
  },
}

const isMethodNotAllowed = (value) =>
  value?.type === 'CallExpression' &&
  value.callee.type === 'Identifier' &&
  value.callee.name === 'methodNotAllowed'

/**
 * A server route with no handler for a method falls through to the HTML shell with 200 (the stack
 * skill's gotcha 33). So every /api/v1 route's handlers end with `ANY: methodNotAllowed(...)`.
 */
const apiRouteAny = {
  meta: {
    type: 'problem',
    docs: { description: 'Require ANY: methodNotAllowed(...) in the handlers of every /api/v1 server route' },
    schema: [],
    messages: {
      missing:
        'An API route without `ANY: methodNotAllowed(...)` answers other methods with the HTML shell and 200. Add it, listing the methods this route takes.',
    },
  },
  create(context) {
    return {
      'Property[key.name="server"] > ObjectExpression > Property[key.name="handlers"]'(node) {
        if (node.value.type !== 'ObjectExpression') return
        const any = node.value.properties.find(
          (p) => p.type === 'Property' && !p.computed && keyName(p) === 'ANY',
        )
        if (!isMethodNotAllowed(any?.value)) context.report({ node: node.key, messageId: 'missing' })
      },
    }
  },
}

/**
 * Worker bindings from `cloudflare:workers` are read inside a handler or `createServerOnlyFn`,
 * never at module scope (the stack skill's Gotcha 2): module code runs once per isolate, before
 * any request, and the client bundle evaluates it too. The import itself is fine.
 */
const workerEnvInHandler = {
  meta: {
    type: 'problem',
    docs: { description: 'Forbid reading cloudflare:workers env at module scope' },
    schema: [],
    messages: {
      moduleScope:
        'A binding read at module scope. Read `env` inside a handler or createServerOnlyFn (stack skill, Gotcha 2).',
    },
  },
  create(context) {
    const reportModuleScopeReads = (variable) => {
      for (const ref of variable.references) {
        if (ref.from.variableScope.type === 'module' || ref.from.variableScope.type === 'global')
          context.report({ node: ref.identifier, messageId: 'moduleScope' })
      }
    }
    return {
      'ImportDeclaration[source.value="cloudflare:workers"] > ImportSpecifier[imported.name="env"]'(node) {
        context.sourceCode.getDeclaredVariables(node).forEach(reportModuleScopeReads)
      },
      // `import * as workers from 'cloudflare:workers'` reaches env as `workers.env`.
      'ImportDeclaration[source.value="cloudflare:workers"] > ImportNamespaceSpecifier'(node) {
        context.sourceCode.getDeclaredVariables(node).forEach((variable) =>
          reportModuleScopeReads({
            references: variable.references.filter(
              (ref) =>
                ref.identifier.parent.type === 'MemberExpression' &&
                ref.identifier.parent.object === ref.identifier &&
                ref.identifier.parent.property.name === 'env',
            ),
          }),
        )
      },
    }
  },
}

/** A `.prepare(...)` call, whose result is a D1 prepared statement. */
const isPrepare = (node) =>
  node?.type === 'CallExpression' &&
  node.callee.type === 'MemberExpression' &&
  !node.callee.computed &&
  node.callee.property.name === 'prepare'

/** The receiver of `.bind()` is a D1 statement: `db.prepare(sql)` itself, or a const set to one. */
function isStatement(node, scope) {
  if (isPrepare(node)) return true
  if (node.type !== 'Identifier') return false
  for (let s = scope; s; s = s.upper) {
    const variable = s.set.get(node.name)
    if (!variable) continue
    const [def] = variable.defs
    return def?.type === 'Variable' && def.parent.kind === 'const' && isPrepare(def.node.init)
  }
  return false
}

const isUndefined = (node) =>
  (node.type === 'Identifier' && node.name === 'undefined') ||
  (node.type === 'UnaryExpression' && node.operator === 'void')

/**
 * The stack skill's Gotcha 9: D1 throws `D1_TYPE_ERROR` on an `undefined` bind, so a missing value
 * binds `null`. Only binds on a D1 statement are checked: `fn.bind(undefined)` is plain JavaScript.
 */
const d1BindNoUndefined = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow binding undefined to a D1 prepared statement' },
    schema: [],
    messages: { undefined: 'D1 throws D1_TYPE_ERROR on an undefined bind. Bind null for a missing value.' },
  },
  create(context) {
    return {
      'CallExpression[callee.type="MemberExpression"][callee.computed=false][callee.property.name="bind"]'(
        node,
      ) {
        if (!isStatement(node.callee.object, context.sourceCode.getScope(node))) return
        for (const arg of node.arguments)
          if (isUndefined(arg)) context.report({ node: arg, messageId: 'undefined' })
      },
    }
  },
}

/**
 * The stack skill's Gotcha 1: D1 has no interactive transactions, so `db.transaction()` fails on
 * `BEGIN`. A repository runs one statement or `db.batch([...])`, with the condition in SQL.
 */
const d1NoTransaction = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow interactive transactions in a D1 repository' },
    schema: [],
    messages: {
      interactive:
        'D1 has no interactive transactions: `.transaction()` fails on BEGIN. Use one statement or `db.batch([...])`, and put the condition in SQL (stack skill, Gotcha 1).',
    },
  },
  create(context) {
    return {
      'CallExpression > MemberExpression.callee[computed=false][property.name="transaction"]'(node) {
        context.report({ node: node.property, messageId: 'interactive' })
      },
    }
  },
}

const FUNCTION = /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/

/**
 * The stack skill's Gotcha 10: create the QueryClient inside getRouter(). A client made once at
 * module level is shared by every request on the server, so one user's cache reaches another's HTML.
 */
const queryClientPerRequest = {
  meta: {
    type: 'problem',
    docs: { description: 'Require the QueryClient to be created inside getRouter(), once per request' },
    schema: [],
    messages: {
      shared:
        "A QueryClient made at module level is shared across requests and leaks one user's cache into another's HTML. Create it inside getRouter().",
    },
  },
  create(context) {
    return {
      'NewExpression[callee.name="QueryClient"]'(node) {
        const inFunction = context.sourceCode.getAncestors(node).some((a) => FUNCTION.test(a.type))
        if (!inFunction) context.report({ node, messageId: 'shared' })
      },
    }
  },
}

const QUERY_PACKAGE = '@tanstack/react-query'
const HOOK = /^use[A-Z]/

/** The import that `id` names, when it comes from React Query; undefined for anything else. */
function queryImport(context, id) {
  for (let scope = context.sourceCode.getScope(id); scope; scope = scope.upper) {
    const def = scope.set.get(id.name)?.defs[0]
    if (def)
      return def.type === 'ImportBinding' && def.parent.source.value === QUERY_PACKAGE ? def.node : undefined
  }
}

/** The React Query hook a call runs (`useQuery(...)`, an alias, `rq.useQuery(...)`), or undefined. */
function queryHookName(context, callee) {
  const member = callee.type === 'MemberExpression' && !callee.computed
  const id = member ? callee.object : callee
  if (id.type !== 'Identifier') return undefined
  const spec = queryImport(context, id)
  if (!spec) return undefined
  const name = member
    ? spec.type === 'ImportSpecifier'
      ? undefined
      : callee.property.name
    : spec.type === 'ImportSpecifier'
      ? (spec.imported.name ?? spec.imported.value)
      : undefined
  return name && HOOK.test(name) ? name : undefined
}

/**
 * The stack skill's "Query keys and options": `hooks/<module>-queries.ts` holds keys and options
 * only, because route loaders import it. The hooks components call live in `use-<module>.ts`.
 */
const queryOptionsOnly = {
  meta: {
    type: 'problem',
    docs: { description: 'Keep React Query hook calls out of the keys-and-options file' },
    schema: [],
    messages: {
      hook: '`{{name}}` is a component hook, and route loaders import this file: keep keys and queryOptions here and call {{name}} from use-<module>.ts.',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const name = queryHookName(context, node.callee)
        if (name) context.report({ node, messageId: 'hook', data: { name } })
      },
    }
  },
}

const D1_MAX_BOUND = 100

/**
 * The stack skill's Gotcha 9: a D1 statement takes at most 100 bound parameters. Counts the
 * arguments written out in `prepare(...).bind(...)`. A spread is dynamic, so its caller chunks it.
 */
const d1BindLimit = {
  meta: {
    type: 'problem',
    docs: { description: 'Limit a D1 prepare().bind() to 100 written-out bound parameters' },
    schema: [],
    messages: {
      over: 'This bind passes {{count}} parameters; D1 takes at most {{max}} per statement. Chunk the rows into several statements (batch them).',
    },
  },
  create(context) {
    return {
      'CallExpression[callee.property.name="bind"][callee.object.callee.property.name="prepare"]'(node) {
        const count = node.arguments.length
        if (count <= D1_MAX_BOUND || node.arguments.some((a) => a.type === 'SpreadElement')) return
        context.report({ node: node.callee.property, messageId: 'over', data: { count, max: D1_MAX_BOUND } })
      },
    }
  },
}

const LOCAL = /^\.\.?\//
const EXTENSION = /\.(?:[cm]?[jt]s|[jt]sx|json)$/

/**
 * The stack skill's Gotcha 25: Vite 8's native config loader needs the extension on every local
 * file `vite.config.ts` imports. Package specifiers resolve through node_modules and are left alone.
 */
const viteConfigImportExtensions = {
  meta: {
    type: 'problem',
    docs: { description: 'Require the file extension on local imports in vite.config.ts' },
    schema: [],
    messages: {
      bare: "Vite 8's native config loader needs the extension: import '{{ source }}.ts' (stack skill, gotcha 25).",
    },
  },
  create(context) {
    const check = (node) => {
      const source = node.source?.value
      if (typeof source !== 'string' || !LOCAL.test(source) || EXTENSION.test(source)) return
      context.report({ node: node.source, messageId: 'bare', data: { source } })
    }
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      ImportExpression: check,
    }
  },
}

const RETIRED_LOADS = new Set(['ensureQueryData', 'prefetchQuery'])

/**
 * The stack skill's Gotcha 11: TanStack Query 5.108 deprecates `ensureQueryData` and
 * `prefetchQuery`. A loader starts its read with `queryClient.query()` or `queryClient.infiniteQuery()`.
 */
const retiredQueryLoads = {
  meta: {
    type: 'problem',
    docs: { description: 'Refuse the deprecated ensureQueryData and prefetchQuery on the query client' },
    schema: [],
    messages: {
      retired:
        '`queryClient.{{ name }}()` is deprecated in TanStack Query 5.108. Use `queryClient.query()` or `queryClient.infiniteQuery()` (stack skill, gotcha 11).',
    },
  },
  create(context) {
    const isClient = (node) =>
      (node.type === 'Identifier' && node.name === 'queryClient') ||
      (node.type === 'MemberExpression' && !node.computed && node.property.name === 'queryClient')
    return {
      'CallExpression > MemberExpression.callee[computed=false]'(node) {
        if (RETIRED_LOADS.has(node.property.name) && isClient(node.object))
          context.report({ node: node.property, messageId: 'retired', data: { name: node.property.name } })
      },
    }
  },
}

const RETRY_ON_MOUNT =
  'NewExpression[callee.name="QueryClient"] Property[key.name="defaultOptions"] > ObjectExpression > Property[key.name="queries"] > ObjectExpression > Property[key.name="retryOnMount"]'

/**
 * The stack skill's Gotcha 18: an explicit `retryOnMount` in the QueryClient's query defaults is
 * `false`, so a query error the server rendered stays on screen instead of refetching on hydration
 * (the refetch flashed a loading state and became the page's LCP). Per-query overrides stay free.
 */
const noRetryOnMount = {
  meta: {
    type: 'problem',
    docs: { description: 'Require retryOnMount: false in the QueryClient query defaults' },
    schema: [],
    messages: {
      retry:
        '`retryOnMount` refetches a server-rendered error on hydration and flashes a loading state. Set it to false (the stack skill, Gotcha 18).',
    },
  },
  create(context) {
    return {
      [RETRY_ON_MOUNT](node) {
        if (node.value.type !== 'Literal' || node.value.value !== false)
          context.report({ node, messageId: 'retry' })
      },
    }
  },
}

const PENDING = { defaultPendingMs: 300, defaultPendingMinMs: 500 }

/**
 * The stack skill's Loading rule: a navigation slower than 300 ms shows the page skeleton, and keeps
 * it for at least 500 ms so it never flashes. Swapped or missing, the skeleton flashes or lags.
 * Per-route `pendingMs` and `pendingMinMs` stay free.
 */
const routerPendingDefaults = {
  meta: {
    type: 'problem',
    docs: { description: 'Require the documented 300 ms pending delay and 500 ms minimum on createRouter()' },
    schema: [],
    messages: {
      wrong:
        '`{{name}}` is {{expected}} ms (the stack skill, Loading): a skeleton after 300 ms, shown for at least 500 ms.',
      missing: 'createRouter() sets `{{name}}: {{expected}}` (the stack skill, Loading).',
    },
  },
  create(context) {
    return {
      'CallExpression[callee.name="createRouter"] > ObjectExpression.arguments:first-child'(node) {
        const props = new Map(
          node.properties.filter((p) => p.type === 'Property').map((p) => [p.key.name, p]),
        )
        for (const [name, expected] of Object.entries(PENDING)) {
          const prop = props.get(name)
          if (!prop) context.report({ node, messageId: 'missing', data: { name, expected } })
          else if (prop.value.type !== 'Literal' || prop.value.value !== expected)
            context.report({ node: prop, messageId: 'wrong', data: { name, expected } })
        }
      },
    }
  },
}

/** The function a node sits in, when that function is `getRouter` (declared or assigned). */
function enclosingGetRouter(context, node) {
  const fn = context.sourceCode.getAncestors(node).findLast((a) => FUNCTION.test(a.type))
  const name = fn?.id?.name ?? (fn?.parent.type === 'VariableDeclarator' ? fn.parent.id.name : undefined)
  return name === 'getRouter' ? fn : undefined
}

/** `setupRouterSsrQueryIntegration({ router, queryClient })`: both keys passed. */
const passesBoth = (node) => {
  const keys = new Set(
    node.arguments[0]?.type === 'ObjectExpression'
      ? node.arguments[0].properties.filter((p) => p.type === 'Property').map((p) => p.key.name)
      : [],
  )
  return keys.has('router') && keys.has('queryClient')
}

/**
 * The stack skill's Streaming rule and Gotcha 10: getRouter() hands its router and its per-request
 * QueryClient to the Router and Query SSR integration. Without it, loader data and streamed queries
 * are fetched on the server but never dehydrated, so the browser fetches them all again.
 */
const routerSsrQuery = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Require getRouter() to pass its router and queryClient to the SSR query integration',
    },
    schema: [],
    messages: {
      missing:
        'getRouter() calls setupRouterSsrQueryIntegration({ router, queryClient }) before returning the router, or server-loaded queries never reach the browser (the stack skill, Streaming).',
    },
  },
  create(context) {
    const routers = []
    const integrated = new Set()
    return {
      'CallExpression[callee.name="createRouter"]'(node) {
        const fn = enclosingGetRouter(context, node)
        if (fn) routers.push({ node, fn })
      },
      'CallExpression[callee.name="setupRouterSsrQueryIntegration"]'(node) {
        const fn = enclosingGetRouter(context, node)
        if (fn && passesBoth(node)) integrated.add(fn)
      },
      'Program:exit'() {
        for (const { node, fn } of routers)
          if (!integrated.has(fn)) context.report({ node, messageId: 'missing' })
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
// Start's import protection treats `*.client.*` as browser-only code, so a server file named that
// way breaks the build (the stack skill's gotcha 28). Components outside server folders keep it.
export const serverFileNames = [
  { 'src/{server,modules/*/server}/**/*.client.*': '*.adapter.*' },
  {
    errorMessage:
      'A server file named *.client.* is browser-only code to Start, and the build breaks. Rename "{{ target }}" to *.adapter.ts or similar (stack skill, gotcha 28).',
  },
]
/** For Zustand stores: server data and its types stay in TanStack Query (the module hooks). */
export const storeImports = {
  regex:
    '^@tanstack/(react-)?query|/hooks/|^\\.\\./hooks|/server/|^\\.\\./server|^@/server|(^|/)types$|\\.functions$',
  message:
    'A store holds client-only state. Server data and its types stay in TanStack Query (the module hooks).',
}

/**
 * For a module's search.ts: route parsers ship in the entry chunk with the route tree, so a schema
 * library there costs every page (stack skill, "Routes, search params and server data"). Types may
 * come from it; the server keeps checking input with the module's Zod schemas.
 */
export const searchParserImports = {
  group: ['zod', 'zod/*'],
  allowTypeImports: true,
  message:
    'A route parser ships on every page: write it as a plain function, not Zod. The server still checks input with the module schemas.',
}

export default {
  meta: { name: 'local' },
  rules: {
    'todo-needs-issue': todoNeedsIssue,
    'exception-needs-issue': exceptionNeedsIssue,
    'view-reads': viewReads,
    'ssr-needs-reason': ssrNeedsReason,
    'ssr-needs-pending-component': ssrNeedsPendingComponent,
    'api-route-any': apiRouteAny,
    'worker-env-in-handler': workerEnvInHandler,
    'd1-bind-no-undefined': d1BindNoUndefined,
    'd1-no-transaction': d1NoTransaction,
    'query-client-per-request': queryClientPerRequest,
    'query-options-only': queryOptionsOnly,
    'd1-bind-limit': d1BindLimit,
    'vite-config-import-extensions': viteConfigImportExtensions,
    'retired-query-loads': retiredQueryLoads,
    'router-pending-defaults': routerPendingDefaults,
    'router-ssr-query': routerSsrQuery,
    'no-retry-on-mount': noRetryOnMount,
    'not-found-needs-component': notFoundNeedsComponent,
    'zod-jitless': zodJitless,
    'server-fn-validator-pass-through': serverFnValidatorPassThrough,
    'server-fn-protection': serverFnProtection,
    'params-need-parse': paramsNeedParse,
    'start-no-auto-code-splitting': startNoAutoCodeSplitting,
    'start-error-adapter': startErrorAdapter,
  },
}
