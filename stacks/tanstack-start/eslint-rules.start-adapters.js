// The stack skill's gotcha 18, kept apart so eslint-rules.js stays readable.

const ADAPTERS =
  'CallExpression[callee.name="createStart"] Property[key.name="serializationAdapters"] > ArrayExpression.value'
const ERROR_ADAPTER = 'appErrorAdapter'

/**
 * The stack skill's gotcha 18: without `appErrorAdapter` in createStart()'s `serializationAdapters`, a
 * query error the server rendered reaches the browser as a plain `Error` without its `code`, the view
 * picks another branch and React throws hydration error 418. Only a literal array is checked; one
 * with a spread may hold the adapter, so it stays free, and other adapters beside it stay free.
 */
export const startErrorAdapter = {
  meta: {
    type: 'problem',
    docs: { description: 'Require appErrorAdapter in the createStart() serializationAdapters array' },
    schema: [],
    messages: {
      missing:
        '`serializationAdapters` leaves out `appErrorAdapter`, so a server-rendered AppError loses its code and hydration fails (the stack skill, gotcha 18). Add it beside the other adapters.',
    },
  },
  create(context) {
    return {
      [ADAPTERS](node) {
        const names = node.elements.map((e) => (e?.type === 'Identifier' ? e.name : undefined))
        if (node.elements.some((e) => e?.type === 'SpreadElement') || names.includes(ERROR_ADAPTER)) return
        context.report({ node, messageId: 'missing' })
      },
    }
  },
}
