// The stack skill's gotcha 19, kept apart so eslint-rules.js stays readable.

/** True when `node` reads `….__zod_globalConfig`, through `??=`, `as` casts and parentheses. */
function readsZodGlobalConfig(node) {
  if (!node) return false
  if (node.type === 'MemberExpression')
    return node.property.name === '__zod_globalConfig' || readsZodGlobalConfig(node.object)
  if (node.type === 'AssignmentExpression') return readsZodGlobalConfig(node.left)
  if (
    node.type === 'TSAsExpression' ||
    node.type === 'TSNonNullExpression' ||
    node.type === 'ChainExpression'
  )
    return readsZodGlobalConfig(node.expression)
  return false
}

/**
 * The stack skill's gotcha 19: Zod probes for eval with `Function('')` on its first parse, and under
 * the CSP that logs a violation in every browser. `src/router.tsx` turns the probe off before the
 * router starts, at module level, through the global config Zod reads. `z.config()` would do the
 * same but pulls all of Zod into the entry chunk, so it does not count.
 */
export const zodJitless = {
  meta: {
    type: 'problem',
    docs: { description: 'Require the module-level `__zod_globalConfig.jitless = true` in src/router.tsx' },
    schema: [],
    messages: {
      missing:
        'Set `globalThis.__zod_globalConfig.jitless = true` at module level, before getRouter() (the stack skill, gotcha 19): without it Zod probes for eval and the CSP logs a violation in every browser. Not `z.config()`: it pulls all of Zod into the entry chunk.',
      notTrue:
        '`__zod_globalConfig.jitless` must be `true` (the stack skill, gotcha 19): otherwise Zod probes for eval and the CSP logs a violation in every browser.',
    },
  },
  create(context) {
    return {
      Program(program) {
        for (const statement of program.body) {
          if (statement.type !== 'ExpressionStatement') continue
          const node = statement.expression
          if (
            node.type !== 'AssignmentExpression' ||
            node.operator !== '=' ||
            node.left.type !== 'MemberExpression' ||
            node.left.property.name !== 'jitless' ||
            !readsZodGlobalConfig(node.left.object)
          )
            continue
          if (node.right.type !== 'Literal' || node.right.value !== true)
            context.report({ node: node.right, messageId: 'notTrue' })
          return
        }
        const getRouter = program.body
          .map((s) => (s.type === 'ExportNamedDeclaration' ? s.declaration : s))
          .find((d) => d?.type === 'FunctionDeclaration' && d.id?.name === 'getRouter')
        context.report({ node: getRouter?.id ?? program, messageId: 'missing' })
      },
    }
  },
}
