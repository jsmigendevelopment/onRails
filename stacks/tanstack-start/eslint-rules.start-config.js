const AUTO_SPLIT = 'autoCodeSplitting'
const keyName = (p) => (p.type !== 'Property' || p.computed ? undefined : (p.key.name ?? p.key.value))

/**
 * The stack skill's "Routes, search params and server data": code splitting is automatic. Start's
 * config schema strips `autoCodeSplitting` and always runs the splitter, so the option on
 * tanstackStart() (or its `router`) does nothing. Other plugins' options of that name stay free.
 */
export const startNoAutoCodeSplitting = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Disallow the autoCodeSplitting option Start strips from tanstackStart()' },
    schema: [],
    messages: {
      ignored:
        "`autoCodeSplitting` does nothing here: Start strips it and always splits each route's component, errorComponent and notFoundComponent. Remove it (the stack skill, Routes, search params and server data).",
    },
  },
  create(context) {
    const check = (object) => {
      for (const p of object.properties)
        if (keyName(p) === AUTO_SPLIT) context.report({ node: p, messageId: 'ignored' })
    }
    return {
      'CallExpression[callee.name="tanstackStart"] > ObjectExpression.arguments:first-child'(node) {
        check(node)
        const router = node.properties.find((p) => keyName(p) === 'router')
        if (router?.value.type === 'ObjectExpression') check(router.value)
      },
    }
  },
}
