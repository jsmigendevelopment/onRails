// The stack skill's gotcha 4, kept apart so eslint-rules.js stays readable.

/** True when `node` is a call chain that starts at `createServerFn(...)`, e.g. `createServerFn().middleware([])`. */
function startsAtCreateServerFn(node) {
  while (node) {
    if (node.type === 'CallExpression') {
      if (node.callee.type === 'Identifier' && node.callee.name === 'createServerFn') return true
      node = node.callee
    } else if (node.type === 'MemberExpression') node = node.object
    else if (node.type === 'TSNonNullExpression' || node.type === 'ChainExpression') node = node.expression
    else return false
  }
  return false
}

const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression'])

/**
 * The stack skill's gotcha 4: a Zod schema passed straight to a server function's `.validator()`
 * throws on bad input, and the browser gets a plain error with no field messages. The pack's server
 * functions pass a typed pass-through (`(data: Input): unknown => data`) and let the controller parse,
 * so bad input comes back as a `validation` envelope with field errors. Only `.validator()` calls on a
 * `createServerFn()` chain are checked; any other `.validator()` is left alone.
 */
export const serverFnValidatorPassThrough = {
  meta: {
    type: 'problem',
    docs: { description: "Require the typed pass-through in a server function's .validator(), not a schema" },
    schema: [],
    messages: {
      direct:
        'Pass the typed pass-through `(data: Input): unknown => data` to `.validator()` and parse in the controller (the stack skill, gotcha 4): a schema here throws on bad input and the browser gets a plain error with no field messages, instead of the `validation` envelope.',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee
        if (
          callee.type !== 'MemberExpression' ||
          callee.computed ||
          callee.property.type !== 'Identifier' ||
          callee.property.name !== 'validator' ||
          !startsAtCreateServerFn(callee.object)
        )
          return
        const [arg] = node.arguments
        if (arg && !FUNCTIONS.has(arg.type)) context.report({ node: arg, messageId: 'direct' })
      },
    }
  },
}
