// Commands that run another command after their own flags (#874, #880): `env -i`, `nice -n 1`, `timeout 5`,
// `stdbuf -oL`. The reader skips the wrapper's flags and values so the head word behind them is the command it checks;
// a flag that moves the folder or builds the command from a string cannot be followed and fails closed (`null`).
import type { Token } from './install-targets.ts'

interface Spec {
  /** Short flags that take a value: the rest of the word (`-n5`) or else the next word. */
  letters: string
  /** Long flags that take the next word as their value (`--user x`; `--user=x` is one word). */
  long: string[]
  /** Words after the flags that are not the command (`timeout`'s duration). */
  positionals: number
}

const OWN = (letters: string, long: string[], positionals = 0): Spec => ({ letters, long, positionals })
const OLD = OWN('nuga', ['--unset', '--adjustment', '--user', '--group'])

const SPECS = new Map<string, Spec>([
  ...['env', 'cross-env', 'sudo', 'time', 'nice', 'nohup', 'exec', 'command', 'builtin'].map(
    (name): [string, Spec] => [name, OLD],
  ),
  ['stdbuf', OWN('ioe', ['--input', '--output', '--error'])],
  ['timeout', OWN('sk', ['--signal', '--kill-after'], 1)],
  ['doas', OWN('u', [])],
  ['ionice', OWN('cnpPu', ['--class', '--classdata', '--pid', '--pgid', '--uid'])],
  ['setsid', OWN('', [])],
])

/** Short flags that move the folder (`env -C`) or build the command from a string (`env -S`), alone or in a cluster. */
const MOVE_LETTERS = 'CS'
const MOVE_LONG = new Set(['--chdir', '--split-string'])

export const isWrapper = (word: string): boolean => SPECS.has(word)

/**
 * Reads a short-flag word like getopt: letters one by one, so `-iC` and `-vC` move, and a value letter takes the rest
 * of the word (`-uC` unsets a variable named C, `-n5`) or else the next word. Returns the extra words it used, or
 * `null` when a letter moves or builds the command.
 */
function shortFlags(word: string, spec: Spec): number | null {
  for (let k = 1; k < word.length; k++) {
    const letter = word[k] ?? ''
    if (MOVE_LETTERS.includes(letter)) return null
    if (spec.letters.includes(letter)) return k + 1 < word.length ? 0 : 1
  }
  return 0
}

/**
 * Where a wrapper's flags end (`command -p`, `nice -n 1`, `env -iu X`, `timeout -s KILL 5`, `sudo -u x`), so the head
 * word is the command it runs; `null` for a flag that moves or builds the command, or one it cannot tell.
 */
export function wrapperFlags(wrapper: string, tokens: Token[], from: number): number | null {
  const spec = SPECS.get(wrapper) ?? OLD
  let i = from
  for (let t = tokens[i]; t?.value.startsWith('-'); t = tokens[i]) {
    if (t.dynamic) return null
    i++
    if (t.value.startsWith('--')) {
      const flag = t.value.split('=')[0] ?? ''
      if (MOVE_LONG.has(flag)) return null
      if (t.value === flag && spec.long.includes(flag)) i++
    } else {
      const extra = shortFlags(t.value, spec)
      if (extra === null) return null
      i += extra
    }
  }
  return i + spec.positionals
}
