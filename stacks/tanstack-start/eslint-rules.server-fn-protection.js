// A server function that collects an identity or a human-verification verdict must act on it before any
// application work (#3630, slice 2). Kept apart so eslint-rules.js stays readable.
import { dirname, relative, resolve, sep } from 'node:path'

const START = '@tanstack/react-start'
// The guard pairs: the middleware that puts a verdict on the context, and the call that enforces it.
const GUARDS = {
  actor: { module: 'src/server/auth', middleware: 'withActor', call: 'asActor', field: 'actor' },
  human: { module: 'src/server/turnstile', middleware: 'withHumanCheck', call: 'asHuman', field: 'human' },
}
const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression'])

const REPAIR =
  'For example: `.middleware([withActor]).handler(({ data, context }) => asActor(context.actor, (actor) => notesApi().get(actor, data)))`.'

/** Repo-relative posix path, without the extension, that an import source names; undefined for a package. */
function moduleOf(source, filename, cwd) {
  if (source.startsWith('@/')) return `src/${source.slice(2)}`.replace(/\.[cm]?[jt]sx?$/, '')
  if (!source.startsWith('.')) return undefined
  return relative(cwd, resolve(dirname(filename), source))
    .split(sep)
    .join('/')
    .replace(/\.[cm]?[jt]sx?$/, '')
}

/** The variable `name` resolves to as seen from `node`, or undefined when nothing declares it. */
function variableAt(sourceCode, node, name) {
  for (let scope = sourceCode.getScope(node); scope; scope = scope.upper) {
    const found = scope.set.get(name)
    if (found) return found
  }
  return undefined
}

/** `{ module, imported }` when `id` resolves to an import binding; undefined for anything else. */
function importOf(context, id) {
  if (id?.type !== 'Identifier') return undefined
  const variable = variableAt(context.sourceCode, id, id.name)
  const def = variable?.defs[0]
  if (def?.type !== 'ImportBinding' || def.node.type !== 'ImportSpecifier') return undefined
  const source = def.parent.source.value
  const imported = def.node.imported.name ?? def.node.imported.value
  return { source, module: moduleOf(source, context.filename, context.cwd), imported }
}

/** Which guard (`actor` or `human`) `id` is, by its import; `kind` picks the middleware or the call. */
function guardOf(context, id, kind) {
  const found = importOf(context, id)
  if (!found) return undefined
  return Object.keys(GUARDS).find(
    (k) => GUARDS[k].module === found.module && GUARDS[k][kind] === found.imported,
  )
}

/** True when `node` calls the `createServerFn` imported from TanStack Start. */
function isCreateServerFn(context, node) {
  if (node.type !== 'CallExpression') return false
  const found = importOf(context, node.callee)
  return found?.source === START && found.imported === 'createServerFn'
}

/** The outermost call of the chain `createServerFn(...).a(...).b(...)` that `start` begins, and its segments. */
function chainFrom(start) {
  const segments = []
  let top = start
  for (;;) {
    const member = top.parent
    if (member?.type !== 'MemberExpression' || member.object !== top || member.computed) break
    const call = member.parent
    if (call?.type !== 'CallExpression' || call.callee !== member) break
    segments.push({ name: member.property.name, call })
    top = call
  }
  return { top, segments }
}

/** The export name the chain is bound to: `export const name = createServerFn()...`. */
function exportName(top) {
  const declarator = top.parent
  if (declarator?.type !== 'VariableDeclarator' || declarator.init !== top) return undefined
  const declaration = declarator.parent?.parent
  if (declaration?.type !== 'ExportNamedDeclaration') return undefined
  return declarator.id.type === 'Identifier' ? declarator.id.name : undefined
}

/**
 * The one expression a function returns: its expression body, or the argument of the only statement
 * of a block body when that is a `return`. Anything else is `{ extra }`: the first statement that runs
 * before (or instead of) the return.
 */
function returned(fn) {
  if (fn.body.type !== 'BlockStatement') return { expr: unwrap(fn.body) }
  const [first] = fn.body.body
  if (fn.body.body.length === 1 && first.type === 'ReturnStatement' && first.argument)
    return { expr: unwrap(first.argument) }
  return { extra: first ?? fn.body }
}

const unwrap = (node) => (node.type === 'AwaitExpression' ? node.argument : node)

const moduleName = (guard) => guard.module.replace(/^src\//, '@/')

/** The guard a name only looks like (`withActor`, `asHuman`, ...), for the report on a look-alike. */
function lookAlike(id, kind) {
  const pair = Object.values(GUARDS).find((g) => g[kind] === id.name)
  return (
    pair && {
      node: id,
      messageId: 'notGuard',
      data: { name: id.name, call: pair[kind], module: moduleName(pair) },
    }
  )
}

/** The guards the chain's `.middleware([...])` calls collect, or the report that stops the check. */
function collectMiddleware(context, segments) {
  const collected = new Set()
  for (const { name, call } of segments) {
    if (name !== 'middleware') continue
    const [list] = call.arguments
    if (list?.type !== 'ArrayExpression')
      return {
        report: {
          node: list ?? call,
          messageId: 'shape',
          data: { why: 'its middleware is not an inline array' },
        },
      }
    for (const el of list.elements) {
      if (el?.type !== 'Identifier')
        return {
          report: {
            node: el ?? list,
            messageId: 'shape',
            data: { why: 'a middleware entry is not a plain name' },
          },
        }
      const guard = guardOf(context, el, 'middleware')
      if (guard) collected.add(guard)
      else if (lookAlike(el, 'middleware')) return { report: lookAlike(el, 'middleware') }
    }
  }
  return { collected }
}

/** The variable the handler binds its `context` to: `({ data, context })` or `({ context: ctx })`. */
function handlerContext(context, handler) {
  const [param] = handler.params
  const prop =
    param?.type === 'ObjectPattern' &&
    param.properties.find(
      (p) => p.type === 'Property' && !p.computed && p.key.type === 'Identifier' && p.key.name === 'context',
    )
  if (!prop || prop.value.type !== 'Identifier')
    return {
      report: {
        node: param ?? handler,
        messageId: 'shape',
        data: { why: 'the handler does not destructure `context` from its argument' },
      },
    }
  return { ctx: variableAt(context.sourceCode, prop.value, prop.value.name) }
}

/** True when `arg` is `<ctx>.<field>` for the handler's own context variable. */
function readsContext(context, arg, ctx, field) {
  return (
    arg?.type === 'MemberExpression' &&
    !arg.computed &&
    arg.object.type === 'Identifier' &&
    arg.property.type === 'Identifier' &&
    arg.property.name === field &&
    variableAt(context.sourceCode, arg.object, arg.object.name) === ctx
  )
}

/** One guard call at the head of the return path: `{ guard, callback }`, `{ done }` or a report. */
function guardStep(context, expr, collected, ctx) {
  if (expr.type !== 'CallExpression' || expr.callee.type !== 'Identifier') return { done: true }
  const guard = guardOf(context, expr.callee, 'call')
  if (!guard) {
    const alike = lookAlike(expr.callee, 'call')
    return alike ? { report: alike } : { done: true }
  }
  const spec = GUARDS[guard]
  if (!collected.has(guard)) return { report: { node: expr, messageId: 'unchecked', data: spec } }
  const [arg, callback] = expr.arguments
  if (!readsContext(context, arg, ctx, spec.field))
    return { report: { node: arg ?? expr, messageId: 'context', data: spec } }
  if (!callback || !FUNCTIONS.has(callback.type))
    return {
      report: {
        node: callback ?? expr,
        messageId: 'shape',
        data: { why: `the ${spec.call} callback is not an inline function` },
      },
    }
  return { guard, callback }
}

/** Peels the guards off the handler's return path, outermost first; the report for the first gap, if any. */
function enforcement(context, handler, collected, ctx) {
  const enforced = new Set()
  for (let fn = handler; ;) {
    const { expr, extra } = returned(fn)
    const pending = GUARDS[[...collected].find((g) => !enforced.has(g)) ?? 'actor']
    if (extra) return { node: extra, messageId: 'before', data: pending }
    const step = guardStep(context, expr, collected, ctx)
    if (step.report) return step.report
    if (step.done) {
      const unmet = [...collected].find((g) => !enforced.has(g))
      return unmet && { node: expr, messageId: 'missing', data: GUARDS[unmet] }
    }
    enforced.add(step.guard)
    fn = step.callback
  }
}

/** The report for one `createServerFn(...)` chain, or undefined when it enforces what it collects. */
function problem(context, start, isPublic) {
  const { top, segments } = chainFrom(start)
  const name = exportName(top)
  if (name && isPublic(name)) return undefined
  const { collected, report } = collectMiddleware(context, segments)
  if (report) return report
  const handlers = segments.filter((s) => s.name === 'handler')
  if (handlers.length !== 1)
    return collected.has('actor')
      ? {
          node: top,
          messageId: 'shape',
          data: { why: 'it has no single `.handler(...)` in the same expression' },
        }
      : { node: start, messageId: 'noActor' }
  const handler = handlers[0].call.arguments[0]
  if (!handler || !FUNCTIONS.has(handler.type))
    return {
      node: handler ?? handlers[0].call,
      messageId: 'shape',
      data: { why: 'its handler is not an inline function' },
    }
  if (!collected.has('actor')) return { node: start, messageId: 'noActor' }
  const bound = handlerContext(context, handler)
  return bound.report ?? enforcement(context, handler, collected, bound.ctx)
}

export const serverFnProtection = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require a server function to enforce the actor and human checks its middleware collects, before any application work',
    },
    schema: [
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          public: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['file', 'export'],
              properties: { file: { type: 'string' }, export: { type: 'string' } },
            },
          },
        },
      },
    ],
    messages: {
      noActor: `This server function never checks who is calling: add \`withActor\` (from @/server/auth) to its middleware and wrap the handler in \`asActor\`. ${REPAIR} A function anyone may call goes in this rule's \`public\` list in eslint.config.js, by file and export.`,
      notGuard: `\`{{name}}\` here is not the {{call}} from {{module}}, so it checks nothing. Import it from {{module}}. ${REPAIR}`,
      missing: `The handler collects \`{{field}}\` with \`{{middleware}}\` but never enforces it: the work here runs before (or without) \`{{call}}(context.{{field}}, ...)\`. Make the guard the handler's only return. ${REPAIR}`,
      before: `Application work runs before the guard. The handler, and each guard's callback, must be a single \`return {{call}}(context.{{field}}, ...)\` with the work inside the last callback. ${REPAIR}`,
      context: `\`{{call}}\` must be given the handler's own \`context.{{field}}\`, the verdict \`{{middleware}}\` put there. ${REPAIR}`,
      unchecked: `\`{{call}}\` reads \`context.{{field}}\`, but \`{{middleware}}\` is not in this function's middleware, so nothing sets it. Add \`{{middleware}}\` to \`.middleware([...])\`.`,
      shape: `This server function's shape can't be checked: {{why}}. Write the chain in one expression with an inline \`.middleware([...])\` array and an inline \`.handler(({ data, context }) => ...)\`. ${REPAIR}`,
    },
  },
  create(context) {
    const declared = context.options[0]?.public ?? []
    const file = relative(context.cwd, context.filename).split(sep).join('/')
    const isPublic = (name) => declared.some((p) => p.file === file && p.export === name)
    return {
      CallExpression(node) {
        if (!isCreateServerFn(context, node)) return
        const report = problem(context, node, isPublic)
        if (report) context.report(report)
      },
    }
  },
}
