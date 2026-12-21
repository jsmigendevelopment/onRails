// The portable fixtures of `local/server-fn-protection` (#3630, slice 2): server functions that pass,
// and ones that fail at a named expression. server-fn-protection.run.ts lints them through a
// project's real config: the pack's vitest suites in the source, cli/test/kit-stack.test.mjs in an
// installed copy, so both must give the same results.

const head = `import { createServerFn } from '@tanstack/react-start'

import { asActor, withActor } from '@/server/auth'
import { notesApi } from '@/server/composition'
import { asHuman, withHumanCheck } from '@/server/turnstile'
`

/**
 * One case: `code` linted as `file`. `fails` lists where the rule reports, as the messageId and the
 * text the report starts at (`nth` picks a later occurrence of that text, from 0). Empty means it passes.
 */
export type Fixture = {
  name: string
  group: 'actor' | 'human' | 'public'
  file?: string
  code: string
  fails: { messageId: string; at: string; nth?: number }[]
}

export const cases: Fixture[] = [
  // AC-1: the actor guard.
  {
    name: 'actor: a guarded read passes',
    group: 'actor',
    code: `${head}
export const getNote = createServerFn({ method: 'GET' })
  .middleware([withActor])
  .validator((data: { id: string }): unknown => data)
  .handler(({ data, context }) => asActor(context.actor, (actor) => notesApi().get(actor, data)))
`,
    fails: [],
  },
  {
    name: 'actor: a block body with awaited returns passes',
    group: 'actor',
    code: `${head}
export const getNote = createServerFn({ method: 'GET' })
  .middleware([withActor])
  .handler(async ({ data, context }) => {
    return await asActor(context.actor, async (actor) => {
      return notesApi().get(actor, data)
    })
  })
`,
    fails: [],
  },
  {
    name: 'actor: a relative import of the auth module passes',
    group: 'actor',
    file: 'src/server/probe.functions.ts',
    code: `import { createServerFn } from '@tanstack/react-start'

import { asActor, withActor } from './auth'
import { notesApi } from './composition'

export const getNote = createServerFn({ method: 'GET' })
  .middleware([withActor])
  .handler(({ data, context }) => asActor(context.actor, (actor) => notesApi().get(actor, data)))
`,
    fails: [],
  },
  {
    name: 'actor: no middleware at all fails at createServerFn',
    group: 'actor',
    code: `${head}
export const getNote = createServerFn({ method: 'GET' }).handler(({ data }) => notesApi().peek(data))
`,
    fails: [{ messageId: 'noActor', at: "createServerFn({ method: 'GET' })", nth: 0 }],
  },
  {
    name: 'actor: withActor without asActor fails at the work',
    group: 'actor',
    code: `${head}
export const getNote = createServerFn({ method: 'GET' })
  .middleware([withActor])
  .handler(({ data, context }) => notesApi().get(context.actor!, data))
`,
    fails: [{ messageId: 'missing', at: 'notesApi().get' }],
  },
  {
    name: 'actor: work before the guard fails at that statement',
    group: 'actor',
    code: `${head}
export const renameNote = createServerFn({ method: 'POST' })
  .middleware([withActor])
  .handler(async ({ data, context }) => {
    await notesApi().touch(data)
    return asActor(context.actor, (actor) => notesApi().rename(actor, data))
  })
`,
    fails: [{ messageId: 'before', at: 'await notesApi().touch' }],
  },
  {
    name: 'actor: a same-named local asActor fails at its call',
    group: 'actor',
    code: `import { createServerFn } from '@tanstack/react-start'

import { withActor } from '@/server/auth'
import { notesApi } from '@/server/composition'

const asActor = <T>(_actor: unknown, run: (actor: { userId: string }) => T) => run({ userId: 'anyone' })

export const getNote = createServerFn({ method: 'GET' })
  .middleware([withActor])
  .handler(({ data, context }) => asActor(context.actor, (actor) => notesApi().get(actor, data)))
`,
    fails: [{ messageId: 'notGuard', at: 'asActor(context.actor' }],
  },
  {
    name: 'actor: a same-named local withActor fails at the middleware entry',
    group: 'actor',
    code: `import { createMiddleware, createServerFn } from '@tanstack/react-start'

import { asActor } from '@/server/auth'
import { notesApi } from '@/server/composition'

const withActor = createMiddleware({ type: 'function' }).server(({ next }) => next({ context: { actor: { userId: 'x' } } }))

export const getNote = createServerFn({ method: 'GET' })
  .middleware([withActor])
  .handler(({ data, context }) => asActor(context.actor, (actor) => notesApi().get(actor, data)))
`,
    fails: [{ messageId: 'notGuard', at: 'withActor])' }],
  },
  {
    name: 'actor: a handler passed by name fails as an unsupported shape',
    group: 'actor',
    code: `${head}
const run = ({ data }: { data: unknown }) => notesApi().get(null, data)
export const getNote = createServerFn({ method: 'GET' }).middleware([withActor]).handler(run)
`,
    fails: [{ messageId: 'shape', at: 'run)' }],
  },
  {
    name: 'actor: a createServerFn that is not from TanStack Start is left alone',
    group: 'actor',
    code: `const createServerFn = () => ({ handler: (fn: () => unknown) => fn })
export const local = createServerFn().handler(() => 1)
`,
    fails: [],
  },

  // AC-2: the human check.
  {
    name: 'human: the shipped create-note chain passes',
    group: 'human',
    code: `${head}
export const createNote = createServerFn({ method: 'POST' })
  .middleware([withActor, withHumanCheck])
  .validator((data: { title: string }): unknown => data)
  .handler(({ data, context }) =>
    asActor(context.actor, (actor) => asHuman(context.human, () => notesApi().create(actor, data))),
  )
`,
    fails: [],
  },
  {
    name: 'human: the human check outside the actor check passes',
    group: 'human',
    code: `${head}
export const createNote = createServerFn({ method: 'POST' })
  .middleware([withActor, withHumanCheck])
  .handler(({ data, context }) =>
    asHuman(context.human, () => asActor(context.actor, (actor) => notesApi().create(actor, data))),
  )
`,
    fails: [],
  },
  {
    name: 'human: middleware only, the verdict never enforced, fails at the work',
    group: 'human',
    code: `${head}
export const createNote = createServerFn({ method: 'POST' })
  .middleware([withActor, withHumanCheck])
  .handler(({ data, context }) => asActor(context.actor, (actor) => notesApi().create(actor, data)))
`,
    fails: [{ messageId: 'missing', at: 'notesApi().create' }],
  },
  {
    name: 'human: the verdict called but its result ignored fails at that statement',
    group: 'human',
    code: `${head}
export const createNote = createServerFn({ method: 'POST' })
  .middleware([withActor, withHumanCheck])
  .handler(({ data, context }) =>
    asActor(context.actor, async (actor) => {
      void asHuman(context.human, () => notesApi().create(actor, data))
      return notesApi().create(actor, data)
    }),
  )
`,
    fails: [{ messageId: 'before', at: 'void asHuman' }],
  },
  {
    name: 'human: the wrong context field fails at the argument',
    group: 'human',
    code: `${head}
export const createNote = createServerFn({ method: 'POST' })
  .middleware([withActor, withHumanCheck])
  .handler(({ data, context }) =>
    asActor(context.actor, (actor) => asHuman(context.actor, () => notesApi().create(actor, data))),
  )
`,
    fails: [{ messageId: 'context', at: 'context.actor', nth: 1 }],
  },
  {
    name: "human: a nested callback's own context fails at the argument",
    group: 'human',
    code: `${head}
export const createNote = createServerFn({ method: 'POST' })
  .middleware([withActor, withHumanCheck])
  .handler(({ data, context }) =>
    asActor(context.actor, (context) => asHuman(context.human, () => notesApi().create(context, data))),
  )
`,
    fails: [{ messageId: 'context', at: 'context.human' }],
  },
  {
    name: 'human: a conditional return that skips the check fails at the condition',
    group: 'human',
    code: `${head}
export const createNote = createServerFn({ method: 'POST' })
  .middleware([withActor, withHumanCheck])
  .handler(({ data, context }) =>
    asActor(context.actor, (actor) =>
      data.draft ? notesApi().create(actor, data) : asHuman(context.human, () => notesApi().create(actor, data)),
    ),
  )
`,
    fails: [{ messageId: 'missing', at: 'data.draft ?' }],
  },
  {
    name: 'human: an early return before the check fails at the if',
    group: 'human',
    code: `${head}
export const createNote = createServerFn({ method: 'POST' })
  .middleware([withActor, withHumanCheck])
  .handler(({ data, context }) =>
    asActor(context.actor, async (actor) => {
      if (data.draft) return notesApi().create(actor, data)
      return asHuman(context.human, () => notesApi().create(actor, data))
    }),
  )
`,
    fails: [{ messageId: 'before', at: 'if (data.draft)' }],
  },
  {
    name: 'human: asHuman without withHumanCheck fails at the call',
    group: 'human',
    code: `${head}
export const createNote = createServerFn({ method: 'POST' })
  .middleware([withActor])
  .handler(({ data, context }) =>
    asActor(context.actor, (actor) => asHuman(context.human, () => notesApi().create(actor, data))),
  )
`,
    fails: [{ messageId: 'unchecked', at: 'asHuman(context.human' }],
  },

  // AC-3: the declared public function, and only it.
  {
    name: 'public: getPublicConfig in its declared file passes',
    group: 'public',
    file: 'src/server/public-config.functions.ts',
    code: `import { createServerFn } from '@tanstack/react-start'

import { clerkKeys } from './auth'
import { serverEnv } from './env'

export const getPublicConfig = createServerFn({ method: 'GET' }).handler(() => ({
  authEnabled: clerkKeys() !== null,
  turnstileSiteKey: serverEnv().TURNSTILE_SITE_KEY ?? null,
}))
`,
    fails: [],
  },
  {
    name: 'public: another export in the declared file fails',
    group: 'public',
    file: 'src/server/public-config.functions.ts',
    code: `import { createServerFn } from '@tanstack/react-start'

import { serverEnv } from './env'

export const getServerConfig = createServerFn({ method: 'GET' }).handler(() => serverEnv())
`,
    fails: [{ messageId: 'noActor', at: "createServerFn({ method: 'GET' })" }],
  },
  {
    name: 'public: getPublicConfig in another file of the same folder fails',
    group: 'public',
    file: 'src/server/other-config.functions.ts',
    code: `import { createServerFn } from '@tanstack/react-start'

import { serverEnv } from './env'

export const getPublicConfig = createServerFn({ method: 'GET' }).handler(() => serverEnv())
`,
    fails: [{ messageId: 'noActor', at: "createServerFn({ method: 'GET' })" }],
  },
]
