// The stack skill's Typed params rule, in its own file so eslint-rules.js stays readable.

/** `createFileRoute('/path/$param')({ ... })`: the options object of a route with a path param. */
const isDynamicRouteOptions = (node) => {
  const call = node?.parent
  if (node?.type !== 'ObjectExpression' || call?.type !== 'CallExpression' || call.arguments[0] !== node)
    return false
  const factory = call.callee
  const [path] = factory.type === 'CallExpression' ? factory.arguments : []
  return (
    factory.callee?.name === 'createFileRoute' &&
    path?.type === 'Literal' &&
    typeof path.value === 'string' &&
    path.value.includes('$')
  )
}

/** The identifier is the router's own `notFound`, imported from @tanstack/react-router. */
function isRouterNotFound(identifier, scope) {
  for (let s = scope; s; s = s.upper) {
    const variable = s.set.get(identifier.name)
    if (!variable) continue
    const [def] = variable.defs
    return (
      def?.type === 'ImportBinding' &&
      def.node.type === 'ImportSpecifier' &&
      def.node.imported.name === 'notFound' &&
      def.parent.source.value === '@tanstack/react-router'
    )
  }
  return false
}

/**
 * The stack skill's Typed params rule: a dynamic route whose loader throws `notFound()` for a valid id
 * that finds nothing gives the route a designed `notFoundComponent`. Without one, the missing record
 * falls through to the app's generic 404 instead of this page's own state.
 */
export const notFoundNeedsComponent = {
  meta: {
    type: 'problem',
    docs: { description: 'Require a notFoundComponent on a dynamic route whose loader throws notFound()' },
    schema: [],
    messages: {
      missing:
        'This loader throws notFound(), but the route has no notFoundComponent. Add `notFoundComponent` to the route options with a designed not-found state (the stack skill, Typed params).',
    },
  },
  create(context) {
    return {
      'ThrowStatement > CallExpression.argument[callee.type="Identifier"]'(call) {
        if (!isRouterNotFound(call.callee, context.sourceCode.getScope(call))) return
        const loader = context.sourceCode
          .getAncestors(call)
          .find((a) => a.type === 'Property' && a.key.name === 'loader' && isDynamicRouteOptions(a.parent))
        if (!loader) return
        const hasView = loader.parent.properties.some(
          (p) => p.type === 'Property' && p.key.name === 'notFoundComponent',
        )
        if (!hasView) context.report({ node: call.parent, messageId: 'missing' })
      },
    }
  },
}
