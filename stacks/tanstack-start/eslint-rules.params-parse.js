// The stack skill's Typed params rule, in its own file so eslint-rules.js stays under 300 lines.

/** A named segment (`$noteId`); a bare `$` is a splat, which the rule leaves alone. */
const NAMED_PARAM = /\$([A-Za-z_]\w*)/
const propertyNamed = (object, name) =>
  object.properties.find((p) => p.type === 'Property' && !p.computed && p.key.name === name)

/**
 * A dynamic page parses its params with `params.parse`, a plain function such as `parseNoteParams`
 * that returns false for a shape that can't match. A server route (`server` and no `component`)
 * has no page to 404, so it is left alone.
 */
export const paramsNeedParse = {
  meta: {
    type: 'problem',
    docs: { description: 'Require params.parse on a createFileRoute page with a named $param segment' },
    schema: [],
    messages: {
      missing:
        '`${{param}}` is never parsed. Add `params: { parse: parseNoteParams }`: a plain function in the module search.ts that returns false for a shape that cannot match (the stack skill, Typed params).',
    },
  },
  create(context) {
    return {
      'CallExpression[callee.type="CallExpression"][callee.callee.name="createFileRoute"]'(node) {
        const [path] = node.callee.arguments
        const [options] = node.arguments
        const param =
          path?.type === 'Literal' && typeof path.value === 'string' && NAMED_PARAM.exec(path.value)
        if (!param || options?.type !== 'ObjectExpression') return
        if (propertyNamed(options, 'server') && !propertyNamed(options, 'component')) return
        const params = propertyNamed(options, 'params')
        if (params?.value.type === 'ObjectExpression' && propertyNamed(params.value, 'parse')) return
        context.report({ node: params ?? options, messageId: 'missing', data: { param: param[1] } })
      },
    }
  },
}
