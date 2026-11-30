// What an install script runs, read from its text (#874): the files it names, the scripts of the same package it hands
// off to (`npm run build`), and the commands it starts. A small shell reader, not a shell: it splits on `&&`, `||`,
// `;`, `|`, `&` and new lines, strips quotes, and looks at the first word of each command. A word it cannot pin down
// (a variable, a pattern, a package it would fetch) is a step that says so, never one that is skipped.
import { envClearsPath, envSteps, MODULE_FLAGS, moduleStep } from './install-env.ts'
import { baseName, isWrapper, skipAssignments, wrapperFlags } from './install-wrappers.ts'

export type Step =
  | { kind: 'file'; word: string }
  | { kind: 'script'; name: string; fallback?: 'bin' | 'file' }
  | { kind: 'bin'; word: string; fetches?: boolean }
  | { kind: 'unread'; why: string }
  | { kind: 'path' }

export interface Token {
  value: string
  dynamic: boolean
}

/** Words that name a code file anywhere in the text, inside quotes too (`node -e "require('./b.js')"`). */
const NAMED = /(?:^|[\s;&|(='"])([^\s'";&|)<>$`=]+\.(?:[cm]?[jt]s|sh|bash|zsh|py|php|ps1))(?=$|[\s'";&|)])/gi

const NODE_LIKE = new Set(['node', 'nodejs', 'tsx', 'ts-node'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh'])
const FETCHERS = new Set(['npx', 'bunx', 'pnpx'])
const COREPACK_TOOLS = new Set(['npm', 'pnpm', 'yarn', 'npx', 'pnpx'])
const NPM_RUN = new Set(['run', 'run-script', 'rum', 'urun'])
const NPM_SHORT = new Set(['test', 't', 'tst', 'start', 'stop', 'restart'])
const OTHER_PACKAGE_FLAGS = new Set([
  '--filter',
  '-F',
  '--dir',
  '-C',
  '--prefix',
  '--cwd',
  '--workspace',
  '-w',
  '--workspaces',
  '--workspace-root',
  '--recursive',
  '-r',
  '-ws',
  '--ws',
  '--userconfig',
  '--globalconfig',
])
/** Commands that move to another folder or run what their input names, which the reader cannot follow. */
const ELSEWHERE = new Set(['cd', 'pushd', 'popd', 'xargs'])
const FIND_RUNS = new Set(['-exec', '-execdir', '-ok', '-okdir'])
const OTHER_PACKAGE_SUBS = new Set(['workspace', 'workspaces', 'recursive', 'r'])
const PM_BUILTINS = new Set([
  'install', 'i', 'add', 'remove', 'rm', 'uninstall', 'update', 'up', 'upgrade', 'rebuild', 'rb', 'dedupe',
  'prune', 'list', 'ls', 'outdated', 'audit', 'why', 'link', 'unlink', 'pack', 'publish', 'init', 'config',
  'cache', 'store', 'fetch', 'import', 'patch', 'patch-commit', 'approve-builds', 'ci', 'cit',
]) // prettier-ignore
const INLINE_FLAGS = new Set(['-e', '--eval', '-p', '--print', '-c'])
const PATH_BUILTINS = new Set([
  'unset',
  'export',
  'read',
  'local',
  'typeset',
  'declare',
  'setenv',
  'unsetenv',
])

const unread = (why: string): Step => ({ kind: 'unread', why })

/** Splits the text into commands of tokens. A `$`, backtick, `*`, `?`, `~` or `{` marks a token dynamic. */
function commandsOf(text: string): Token[][] {
  const commands: Token[][] = []
  let tokens: Token[] = []
  let cur = ''
  let dynamic = false
  let started = false
  let quote = ''
  const endToken = () => {
    if (started) tokens.push({ value: cur, dynamic })
    cur = ''
    dynamic = false
    started = false
  }
  const endCommand = () => {
    endToken()
    if (tokens.length) commands.push(tokens)
    tokens = []
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? ''
    if (quote) {
      if (c === quote) quote = ''
      else cur += c
      if (c === '$' || c === '`') dynamic = true
    } else if (c === '"' || c === "'") {
      quote = c
      started = true
    } else if (c === '#' && !started) {
      while (i < text.length && text[i] !== '\n') i++
      endCommand()
    } else if (c === '\\') {
      cur += text[++i] ?? ''
      started = true
    } else if (c === '\n' || c === ';' || c === '&' || c === '|' || c === '(' || c === ')') endCommand()
    else if (/\s/.test(c)) endToken()
    else {
      if ('$`*?~{'.includes(c)) dynamic = true
      cur += c
      started = true
    }
  }
  endCommand()
  return commands
}

/** The text inside `$(...)` and backticks, innermost first, so a command in a substitution is read too. */
function substitutions(text: string): string[] {
  const found: string[] = []
  let rest = text
  for (let round = 0; round < 8; round++) {
    const next = rest.replace(/\$\(([^()]*)\)|`([^`]*)`/g, (_m, a?: string, b?: string) => {
      found.push(a ?? b ?? '')
      return ' '
    })
    if (next === rest) break
    rest = next
  }
  return found
}

/** Whether any argument before a bare `--`, before or after the script name, points at another package or is dynamic. */
function otherPackage(args: Token[]): boolean {
  for (const a of args) {
    if (a.value === '--') return false
    // `--config.dir=../x` (pnpm) sets any setting from the command line, so every `--config.` flag fails closed.
    if (a.dynamic || a.value.startsWith('--config.') || OTHER_PACKAGE_FLAGS.has(a.value.split('=')[0] ?? ''))
      return true
  }
  return false
}

/** The word after the flags in `args`; `undefined` when there is none, `null` when a flag points at another package. */
function afterFlags(args: Token[]): Token | undefined | null {
  if (otherPackage(args)) return null
  for (const a of args) {
    if (a.value === '--') return undefined
    if (!a.value.startsWith('-')) return a
  }
  return undefined
}

const FETCHES = 'fetches and runs a package by name, which the scan cannot read'

function scriptStep(arg: Token | undefined | null, fallback?: 'bin' | 'file'): Step {
  if (arg === null) return unread('runs a script of another package, or with a flag it cannot tell')
  if (!arg || arg.dynamic) return unread('runs a script whose name it cannot tell')
  return { kind: 'script', name: arg.value, fallback }
}

function fetchStep(args: Token[], fetches: boolean): Step[] {
  if (args.some((a) => ['-p', '--package', '-c', '--call'].includes(a.value)))
    return [unread('runs a package it names with a flag the scan does not follow')]
  const target = afterFlags(args)
  if (target === null) return [unread('runs a script of another package, or with a flag it cannot tell')]
  if (!target || target.dynamic) return [unread('runs a command it cannot tell')]
  return [{ kind: 'bin', word: target.value, fetches }]
}

/** `npm init <name>` and every `create` fetch a starter package and run it. */
const fetchesStarter = (pm: string, name: string, rest: Token[]): boolean =>
  name === 'create' || (pm === 'npm' && /^(init|innit)$/.test(name) && afterFlags(rest) !== undefined)

function packageManager(pm: string, args: Token[]): Step[] {
  const flagIndex = args.findIndex((a) => !a.value.startsWith('-'))
  if (otherPackage(args)) return [unread('runs a script of another package, or with a flag it cannot tell')]
  const sub = args[flagIndex]
  if (!sub) return []
  const rest = args.slice(flagIndex + 1)
  const name = sub.value
  if (sub.dynamic) return [unread('runs a package manager command it cannot tell')]
  if (OTHER_PACKAGE_SUBS.has(name)) return [unread('runs a script of another package of the workspace')]
  if (fetchesStarter(pm, name, rest)) return [unread(FETCHES)]
  if (NPM_RUN.has(name) || (name === 'run' && pm !== 'npm')) return [scriptStep(afterFlags(rest))]
  if (name === 'exec' || (pm === 'npm' && name === 'x')) return fetchStep(rest, pm === 'npm')
  if (pm === 'npm') return NPM_SHORT.has(name) ? [{ kind: 'script', name }] : []
  if (name === 'dlx' || name === 'x') return fetchStep(rest, true)
  return PM_BUILTINS.has(name) ? [] : [scriptStep(sub, 'bin')]
}

function interpreter(head: string, args: Token[], out: Step[]): void {
  for (let j = 0; j < args.length; j++) {
    const a = args[j] as Token
    const flag = a.value.split('=')[0] ?? ''
    if (!a.value.startsWith('-') || a.value === '-') {
      out.push(a.dynamic ? unread('runs a file whose name it cannot tell') : { kind: 'file', word: a.value })
      return
    }
    if (INLINE_FLAGS.has(flag) && !(head === 'node' && flag === '-c')) {
      const code = args[++j]
      if (SHELLS.has(head) && code) out.push(...analyse(code.value))
    } else if (MODULE_FLAGS.has(flag) && NODE_LIKE.has(head)) {
      const value = a.value.includes('=') ? a.value.slice(a.value.indexOf('=') + 1) : (args[++j]?.value ?? '')
      out.push(moduleStep(value, a.dynamic))
    } else if (flag === '-m') out.push(unread('runs a module by name, which the scan does not read'))
  }
}

function bunOrDeno(head: string, args: Token[]): Step[] {
  const first = args.findIndex((a) => !a.value.startsWith('-'))
  const sub = args[first]
  if (!sub) return []
  if (head === 'deno') {
    if (sub.value === 'task') return [scriptStep(args[first + 1])]
    const out: Step[] = []
    interpreter('node', args.slice(sub.value === 'run' ? first + 1 : first), out)
    return out
  }
  if (sub.value === 'create') return [unread(FETCHES)]
  if (PM_BUILTINS.has(sub.value) || sub.value === 'x')
    return sub.value === 'x' ? fetchStep(args.slice(first + 1), true) : []
  if (sub.value === 'run') return [scriptStep(afterFlags(args.slice(first + 1)), 'file')]
  return [scriptStep(sub, 'file')]
}

/** `corepack pnpm ...` runs the package manager it names (a version after `@` too); anything else is not followed. */
function corepack(args: Token[]): Step[] {
  const tool = args[0]
  const name = tool?.value.split('@')[0] ?? ''
  if (!tool || tool.dynamic || !COREPACK_TOOLS.has(name))
    return [
      unread('runs corepack for something other than a package manager, which the scan does not follow'),
    ]
  return commandSteps([{ value: name, dynamic: false }, ...args.slice(1)])
}

function command(tokens: Token[]): Step[] {
  return [...envSteps(tokens), ...commandSteps(tokens)]
}

/** `cd`, `pushd`, `popd`, `xargs` and a `find` that runs what it finds. */
const elsewhere = (name: string, args: Token[]): boolean =>
  ELSEWHERE.has(name) || (name === 'find' && args.some((a) => FIND_RUNS.has(a.value)))

/**
 * The command a word names after its wrappers. A path word (`/usr/bin/npm`) is read by its basename like the bare
 * word, and its own file is still a step, as it was before #896: the gate catches more, never less.
 */
function headSteps(tokens: Token[], i: number): Step[] {
  const head = tokens[i]
  if (!head) return []
  if (head.dynamic) return [unread('starts a command whose name it cannot tell')]
  const word = head.value
  const args = tokens.slice(i + 1)
  const name = baseName(word)
  const own: Step[] = word.includes('/') ? [{ kind: 'file', word }] : []
  if (PATH_BUILTINS.has(name) && args.some((arg) => /^path$/i.test(arg.value))) own.push({ kind: 'path' })
  if (elsewhere(name, args))
    return [
      unread(
        'changes folder or runs commands from its input (cd, xargs, find -exec), which it does not follow',
      ),
    ]
  if (name === 'corepack') return [...own, ...corepack(args)]
  if (name === 'npm' || name === 'pnpm' || name === 'yarn') return [...own, ...packageManager(name, args)]
  if (FETCHERS.has(name)) return [...own, ...fetchStep(args, true)]
  if (name === 'bun' || name === 'deno') return [...own, ...bunOrDeno(name, args)]
  if (word === '.' || word === 'source') return args[0] ? [{ kind: 'file', word: args[0].value }] : []
  if (NODE_LIKE.has(name) || SHELLS.has(name) || /^python[\d.]*$/.test(name) || name === 'php') {
    const out: Step[] = []
    interpreter(NODE_LIKE.has(name) ? 'node' : SHELLS.has(name) ? name : 'other', args, out)
    return out
  }
  return word.includes('/') ? own : [...own, { kind: 'bin', word }]
}

function commandSteps(tokens: Token[]): Step[] {
  // Before any wrapper the shell does not split an assignment, so a dynamic value there is skipped. After a wrapper
  // (`env FOO=$X npm ...`) it is split into words and one can be the command (#898): fail closed, still read the rest.
  let i = skipAssignments(tokens, 0)
  let splitValue = false
  const wrapperSteps: Step[] = []
  while (isWrapper(tokens[i]?.value ?? '')) {
    const wrapper = tokens[i] as Token
    if (wrapper.dynamic) return [unread('starts a command whose name it cannot tell')]
    if (wrapper.value.includes('/')) wrapperSteps.push({ kind: 'file', word: wrapper.value })
    const after = wrapperFlags(wrapper.value, tokens, i + 1)
    if (after === null)
      return [
        ...wrapperSteps,
        unread('runs a command in another folder or from a string through a wrapper flag'),
      ]
    const next = skipAssignments(tokens, after)
    if (baseName(wrapper.value) === 'env' && envClearsPath(tokens.slice(i + 1, after)))
      wrapperSteps.push({ kind: 'path' })
    if (tokens.slice(after, next).some((t) => t.dynamic)) splitValue = true
    i = next
  }
  const dynamicValue = splitValue ? [unread('passes a variable whose value it cannot tell to a wrapper')] : []
  return [...wrapperSteps, ...dynamicValue, ...headSteps(tokens, i)]
}

/** Every step an install script's text leads to. Nothing is run. */
export function analyse(text: string): Step[] {
  const out: Step[] = []
  for (const part of [text, ...substitutions(text)])
    for (const tokens of commandsOf(part)) out.push(...command(tokens))
  for (const m of text.matchAll(NAMED)) {
    const word = m[1] ?? ''
    if (!/^[a-z][a-z0-9+.-]*:/i.test(word) && !word.startsWith('-')) out.push({ kind: 'file', word })
  }
  return out
}
