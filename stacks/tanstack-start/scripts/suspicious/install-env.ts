// What the environment of an install-script command changes (#874): a `NODE_OPTIONS` preload, and package manager
// settings that point a hand-off at another folder. Read from the command's words only; nothing is run.
import type { Step, Token } from './install-targets.ts'

export const MODULE_FLAGS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader'])

const unread = (why: string): Step => ({ kind: 'unread', why })

export function moduleStep(value: string, dynamic: boolean): Step {
  if (dynamic) return unread('preloads a module whose name it cannot tell')
  return /^\.{1,2}\//.test(value)
    ? { kind: 'file', word: value }
    : unread('preloads a package module it does not read')
}

/** A `NODE_OPTIONS=` value (an assignment, `env` or `export`) preloads modules just like `node -r`. */
function nodeOptions(tokens: Token[]): Step[] {
  const out: Step[] = []
  for (const t of tokens) {
    if (!t.value.startsWith('NODE_OPTIONS=')) continue
    const words = t.value.slice('NODE_OPTIONS='.length).split(/\s+/)
    for (let j = 0; j < words.length; j++) {
      const word = words[j] ?? ''
      // `$NODE_OPTIONS` keeps what the person already set; any other variable could hold a preload.
      if (/[$`]/.test(word) && !/^\$\{?NODE_OPTIONS\}?$/.test(word))
        out.push(unread('sets NODE_OPTIONS to a value it cannot tell'))
      if (!MODULE_FLAGS.has(word.split('=')[0] ?? '')) continue
      const value = word.includes('=') ? word.slice(word.indexOf('=') + 1) : (words[++j] ?? '')
      out.push(moduleStep(value, /[$`]/.test(value)))
    }
  }
  return out
}

/**
 * An `npm_config_*` or `pnpm_config_*` variable (any case; an assignment, `env` or `export`) is a package manager
 * setting: `prefix`, `workspace`, `dir` and others send `npm run a` to another package's `a`. The scan keeps no list of
 * safe ones, so every such word fails closed.
 */
function configEnv(tokens: Token[]): Step[] {
  return tokens.some((t) => /^p?npm_config_\w*(=|$)/i.test(t.value))
    ? [
        unread(
          'sets a package manager setting through the environment, which can point it at another package',
        ),
      ]
    : []
}

/** Every step the environment words of one command lead to. */
export function envSteps(tokens: Token[]): Step[] {
  const changesPath = tokens.some((t) => /^PATH\+?=/i.test(t.value))
  return [...(changesPath ? [{ kind: 'path' } as const] : []), ...configEnv(tokens), ...nodeOptions(tokens)]
}

/** The env wrapper can clear PATH, even without a PATH assignment. */
export function envClearsPath(flags: Token[]): boolean {
  return flags.some(({ value }, i) => {
    if (value === '-' || /^-[0vi]*i/.test(value)) return true
    if (/^-[0vi]*upath$/i.test(value)) return true
    const [flag = '', attached] = value.split('=', 2)
    if (flag.startsWith('--i') && '--ignore-environment'.startsWith(flag)) return true
    const unset = /^-[0vi]*u$/.test(flag) || (flag.startsWith('--u') && '--unset'.startsWith(flag))
    return unset && /^path$/i.test(attached ?? flags[i + 1]?.value ?? '')
  })
}
