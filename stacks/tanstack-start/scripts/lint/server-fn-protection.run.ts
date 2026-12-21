// Lints the fixtures of server-fn-protection.fixtures.ts through the real ESLint config of a project
// (#3630, slice 2). Run as a script in a project (`node scripts/lint/server-fn-protection.run.ts`)
// it prints the results as JSON; with `--expected` it prints what the fixtures expect, in the same form.
// cli/test/kit-stack.test.mjs compares the two, in the source and in an installed copy.
import { pathToFileURL } from 'node:url'

import { cases } from './server-fn-protection.fixtures.ts'

export const RULE = 'local/server-fn-protection'
const PROBE = 'src/modules/notes/server/probe.functions.ts'

/** 1-based line and column of the `nth` occurrence of `needle` in `code`. */
export function at(code: string, needle: string, nth = 0) {
  let index = -1
  for (let i = 0; i <= nth; i++) {
    index = code.indexOf(needle, index + 1)
    if (index < 0) throw new Error(`fixture: "${needle}" (occurrence ${nth}) is not in the code`)
  }
  const before = code.slice(0, index).split('\n')
  return { line: before.length, column: before.at(-1)!.length + 1 }
}

/** Where each case should be reported, in the form `run` returns. */
export type Result = { name: string; reports: { messageId: string; line: number; column: number }[] }

export function expected(): Result[] {
  return cases.map((c) => ({
    name: c.name,
    reports: c.fails.map((f) => ({ messageId: f.messageId, ...at(c.code, f.at, f.nth ?? 0) })),
  }))
}

/** Lints every case through the real config of the project at `cwd`; this rule's reports only. */
export async function run(cwd = process.cwd()): Promise<Result[]> {
  const { ESLint } = await import('eslint')
  const { default: tseslint } = await import('typescript-eslint')
  const eslint = new ESLint({ cwd, overrideConfig: tseslint.configs.disableTypeChecked })
  const out: Result[] = []
  for (const c of cases) {
    const [result] = await eslint.lintText(c.code, { filePath: `${cwd}/${c.file ?? PROBE}` })
    const fatal = (result?.messages ?? []).filter((m) => m.fatal)
    if (fatal.length) throw new Error(`fixture "${c.name}" does not parse: ${fatal[0]!.message}`)
    out.push({
      name: c.name,
      reports: (result?.messages ?? [])
        .filter((m) => m.ruleId === RULE)
        .map((m) => ({ messageId: m.messageId ?? '', line: m.line, column: m.column })),
    })
  }
  return out
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const out = process.argv.includes('--expected') ? expected() : await run()
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`)
}
