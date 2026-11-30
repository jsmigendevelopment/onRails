// Commands that run another command after their own flags (#874, #880, #892, #896): `env -i`, `nice -n 1`, `timeout 5`,
// `stdbuf -oL`. The reader skips the wrapper's flags and values so the head word behind them is the command it checks.
// Each wrapper has its own flag list, from its man page or source: a flag it does not have, a flag that moves the
// folder or builds the command from a string, and an ambiguous long-option prefix cannot be followed and fail closed
// (`null`).
import type { Token } from './install-targets.ts'

type Kind = 'plain' | 'value' | 'move'

interface Spec {
  /** Short flags by what they do: `plain` takes nothing, `value` takes the rest of the word or else the next word. */
  short: Record<Kind, string>
  /** Long flags (without the dashes). GNU getopt_long also takes any unambiguous prefix of one. */
  long: Record<Kind, string[]>
  /** Words after the flags that are not the command (`timeout`'s duration). */
  positionals: number
}

const OWN = (short: Partial<Spec['short']>, long: Partial<Spec['long']>, positionals = 0): Spec => ({
  short: { plain: '', value: '', move: '', ...short },
  long: { plain: [], value: [], move: [], ...long },
  positionals,
})

const HELP = ['help', 'version']

const SPECS = new Map<string, Spec>([
  // coreutils env (-a and --argv0 since 8.30); -C and -S move or build the command; --*-signal take only `=value`.
  [
    'env',
    OWN(
      { plain: 'i0v', value: 'ua', move: 'CS' },
      {
        plain: [
          'ignore-environment',
          'null',
          'debug',
          'block-signal',
          'default-signal',
          'ignore-signal',
          'list-signal-handling',
          ...HELP,
        ],
        value: ['unset', 'argv0'],
        move: ['chdir', 'split-string'],
      },
    ),
  ],
  // cross-env (npm) takes no flags: the first word that is not NAME=value is the command.
  ['cross-env', OWN({}, {})],
  // sudo: -D and -R move, -i and -s run a shell, -e edits, -C and -S are kept as moves (#880 pinned `sudo -iC 3`).
  [
    'sudo',
    OWN(
      { plain: 'ABbEHKklnPVv', value: 'ghprTtUu', move: 'CDRSise' },
      {
        plain: [
          'askpass',
          'background',
          'bell',
          'preserve-env',
          'set-home',
          'remove-timestamp',
          'reset-timestamp',
          'list',
          'non-interactive',
          'preserve-groups',
          'validate',
          ...HELP,
        ],
        value: ['group', 'host', 'prompt', 'role', 'command-timeout', 'type', 'other-user', 'user'],
        move: ['close-from', 'chdir', 'edit', 'login', 'chroot', 'stdin', 'shell'],
      },
    ),
  ],
  // GNU time (-f, -o) and the BSD ones (-l, -h); bash's `time` keyword only has -p.
  [
    'time',
    OWN(
      { plain: 'apvqVlh', value: 'fo' },
      { plain: ['portability', 'append', 'verbose', 'quiet', ...HELP], value: ['format', 'output'] },
    ),
  ],
  // nice -5 is the old form of -n 5.
  ['nice', OWN({ plain: '0123456789', value: 'n' }, { plain: HELP, value: ['adjustment'] })],
  ['nohup', OWN({}, { plain: HELP })],
  ['exec', OWN({ plain: 'cl', value: 'a' }, {})],
  ['command', OWN({ plain: 'pvV' }, {})],
  ['builtin', OWN({}, {})],
  ['stdbuf', OWN({ value: 'ioe' }, { plain: HELP, value: ['input', 'output', 'error'] })],
  [
    'timeout',
    OWN(
      { plain: 'fpv', value: 'sk' },
      { plain: ['foreground', 'preserve-status', 'verbose', ...HELP], value: ['signal', 'kill-after'] },
      1,
    ),
  ],
  // doas -C checks a config file given by name; kept as a move (#880).
  ['doas', OWN({ plain: 'Lns', value: 'u', move: 'C' }, {})],
  [
    'ionice',
    OWN(
      { plain: 'txhV', value: 'cnpPu' },
      { plain: ['ignore', 'hex', ...HELP], value: ['class', 'classdata', 'pid', 'pgid', 'uid'] },
    ),
  ],
  ['setsid', OWN({ plain: 'cfwhV' }, { plain: ['ctty', 'fork', 'wait', ...HELP] })],
])

/**
 * The last part of a path word, lower-cased, so `/usr/bin/env` and `./node_modules/.bin/env` are read as `env` (#896)
 * and `ENV` or `Sudo` too: a case-insensitive disk (macOS) runs them (#898). Reading more words as wrappers fails closed.
 */
export const baseName = (word: string): string => (word.split('/').pop() ?? word).toLowerCase()

export const isWrapper = (word: string): boolean => SPECS.has(baseName(word))

/** The index after the `NAME=value` words that start at `from`. */
export function skipAssignments(tokens: Token[], from: number): number {
  let i = from
  while (/^[A-Za-z_]\w*\+?=/.test(tokens[i]?.value ?? '')) i++
  return i
}

/** What a long flag is: its own name, else the one flag it is a prefix of; `null` for none or an ambiguous prefix. */
function longKind(name: string, spec: Spec): Kind | null {
  const all = (['plain', 'value', 'move'] as const).flatMap((kind) =>
    spec.long[kind].map((n) => [n, kind] as const),
  )
  const exact = all.find(([n]) => n === name)
  if (exact) return exact[1]
  const prefixed = all.filter(([n]) => n.startsWith(name))
  return prefixed.length === 1 ? (prefixed[0]?.[1] ?? null) : null
}

/**
 * Reads a short-flag word like getopt: letters one by one, so `-iC` and `-vC` move, and a value letter takes the rest
 * of the word (`-uC` unsets a variable named C, `-n5`) or else the next word. Returns the extra words it used, or
 * `null` when a letter moves, builds the command or is not one of the wrapper's.
 */
function shortFlags(word: string, spec: Spec): number | null {
  for (let k = 1; k < word.length; k++) {
    const letter = word[k] ?? ''
    if (spec.short.value.includes(letter)) return k + 1 < word.length ? 0 : 1
    if (!spec.short.plain.includes(letter)) return null
  }
  return 0
}

/** A long flag word: the extra words it used (its value, when not given with `=`), or `null` as for `shortFlags`. */
function longFlag(word: string, spec: Spec): number | null {
  const [name = '', ...attached] = word.slice(2).split('=')
  if (name === '') return 0
  const kind = longKind(name, spec)
  if (kind === null || kind === 'move') return null
  return kind === 'value' && attached.length === 0 ? 1 : 0
}

/**
 * Where a wrapper's flags end (`command -p`, `nice -n 1`, `env -iu X`, `timeout -s KILL 5`, `sudo -u x`), so the head
 * word is the command it runs; `null` for a flag that moves or builds the command, or one it cannot tell.
 */
export function wrapperFlags(wrapper: string, tokens: Token[], from: number): number | null {
  const spec = SPECS.get(baseName(wrapper))
  if (!spec) return null
  let i = from
  for (let t = tokens[i]; t?.value.startsWith('-'); t = tokens[i]) {
    if (t.dynamic) return null
    i++
    const extra = t.value.startsWith('--') ? longFlag(t.value, spec) : shortFlags(t.value, spec)
    if (extra === null) return null
    // Word splitting could turn a dynamic value into several words, one of them the command (#896).
    if (tokens.slice(i, i + extra).some((v) => v.dynamic)) return null
    i += extra
  }
  if (tokens.slice(i, i + spec.positionals).some((v) => v.dynamic)) return null
  return i + spec.positionals
}
