// The declared-bin exception uses this smaller grammar. The shared scanner still reads all script forms.
import { isWrapper } from './install-wrappers.ts'

const PLAIN_NAME = /^[A-Za-z0-9._-]+$/
const LITERAL = /^[A-Za-z0-9_./@,:+=%-]+$/
const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/
const SHELL_CONTROL = new Set([
  '.', 'source', 'alias', 'unalias', 'cd', 'pushd', 'popd', 'eval', 'export', 'unset', 'readonly', 'read',
  'local', 'declare', 'typeset', 'set', 'setenv', 'unsetenv', 'shift', 'hash', 'enable', 'trap', 'let',
  'getopts', 'readarray', 'mapfile', 'printf', 'autoload', 'setopt', 'unsetopt',
  'function', 'if', 'then', 'elif', 'else', 'fi', 'for', 'while', 'until', 'do', 'done', 'case',
  'in', 'esac', 'select', 'coproc', 'shopt', 'sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'csh', 'tcsh',
  'corepack', 'bun', 'deno', 'bunx', 'pnpx',
]) // prettier-ignore

/** A command form whose literal head or exec operand can be looked up without shell expansion. */
function addCommand(words: string[], bins: Set<string>): boolean {
  const [head = '', sub = '', operand = '', ...args] = words
  const name = head.toLowerCase()
  if (
    !PLAIN_NAME.test(head) ||
    words.some((word) => !LITERAL.test(word) || ASSIGNMENT.test(word)) ||
    SHELL_CONTROL.has(name) ||
    isWrapper(head)
  )
    return false

  if (name === 'pnpm' || name === 'npm' || name === 'yarn') {
    if (head !== name) return false
    if (!PLAIN_NAME.test(operand) || operand.startsWith('-')) return false
    if (sub === 'run') return true
    if (sub !== 'exec' || head === 'yarn') return false
    if (head === 'npm' && args.some((word) => word.startsWith('-'))) return false
    bins.add(operand)
  } else if (name === 'npx') {
    if (head !== name || !PLAIN_NAME.test(sub) || words.slice(1).some((word) => word.startsWith('-')))
      return false
    bins.add(sub)
  } else bins.add(head)
  return true
}

/** The candidate commands in a script of simple literal commands and hand-offs, or no proof. */
export function declaredCommands(text: string): ReadonlySet<string> | undefined {
  const bins = new Set<string>()
  const parts = text.split(/(&&|\|\||;|\n)/)
  let needsCommand = false
  for (let i = 0; i < parts.length; i += 2) {
    const words = parts[i]?.match(/[^ \t]+/g)
    const separator = parts[i + 1]
    if (!words) {
      if (separator && separator !== '\n') return undefined
      continue
    }
    if (!addCommand(words, bins)) return undefined
    needsCommand = separator === '&&' || separator === '||'
  }
  return needsCommand ? undefined : bins
}
