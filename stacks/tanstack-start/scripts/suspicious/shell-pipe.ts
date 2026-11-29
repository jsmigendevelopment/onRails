// The download-pipe rule of the suspicious-code check (#882): a pipe that hands a `curl` or `wget` download to a shell
// or an interpreter. Code, not one regular expression: a lookbehind for the downloader from every pipe cost over a
// second per megabyte of pipes, and a bounded one let padding hide the downloader. This reads the text once, in order
// (the downloaders, the line ends and the pipes), so the downloader may be anywhere before the pipe on its line.

const DOWNLOADER = /\b(?:curl|wget)\b/g
// A line end that a backslash does not join to the next line (a backslash line end keeps one command going).
const LINE_END = /(?<!\\\r?)\n/g
// A pipe (`|` or `|&`), with the command on the next line too.
const PIPE = /\|&?[ \t\r]*(?:\\?\n[ \t\r]*)*/g
// How much of the command after a pipe is read. A longer one is cut there: what is past it is not read.
const COMMAND_MAX = 400

const SHELLS = new Set('sh bash zsh dash ksh ash csh tcsh fish pwsh powershell'.split(' '))
// Wrappers that run the command after them, each with the short options that take the next word as their value
// (`sudo -u root`, `nice -n 10`). Any other option, a number (`timeout 5`) or `NAME=value` is skipped on its own.
const WRAPPERS = new Map(
  Object.entries({
    sudo: 'ugCDhprtU',
    doas: 'uC',
    env: 'uC',
    su: '',
    busybox: '',
    xargs: 'nPIdLsaE',
    setsid: '',
    nice: 'n',
    time: 'fo',
    timeout: 'sk',
    stdbuf: 'ioe',
    command: '',
    exec: 'a',
    nohup: '',
  }),
)
const LONG_WITH_VALUE =
  /^--(?:user|group|signal|kill-after|chdir|unset|max-args|max-procs|replace|delimiter|arg-file|adjustment)$/
/** A pipe straight into a shell: the first shell pattern of rules-shell.ts flags it on any line, downloader or not. */
export const PIPE_TO_SH = String.raw`\|[ \t]*(?:sudo\s+)?(?:ba|z|da|k|a)?sh\b`
// That pattern already makes a finding at such a pipe, on the same line: reading it again would only add a duplicate.
const PIPE_TO_SH_AT = new RegExp(PIPE_TO_SH, 'y')
// A shell by name, or by path, as the whole first word after a pipe (`| sh`, `| /bin/bash -s`).
const BARE_SHELL = /(?:\/[\w./-]*\/)?(?:(?:ba|z|da|k|a|c|tc|fi)?sh|pwsh|powershell)(?![\w.-])/y
const INTERPRETER = /^(?:python[\d.]*|perl|ruby|node|php|lua|bun|deno)$/
const READS_STDIN = /stdin|STDIN|\/dev\/(?:fd\/0|stdin)|readFileSync\(\s*0/

/** Where each pipe starts whose command runs its input, on a line that has a `curl` or `wget` before that pipe. */
export function downloadPipes(text: string): number[] {
  const downloads = [...text.matchAll(DOWNLOADER)].map((m) => m.index)
  if (downloads.length === 0) return []
  const afterDownload = downloadLines(text, downloads)
  const found: number[] = []
  // A line is one finding: once a pipe on it is found, the rest of its pipes are not read.
  let foundUntil = -1
  for (const m of text.matchAll(PIPE)) {
    if (m.index < foundUntil || !afterDownload(m.index) || !pipeRuns(text, m)) continue
    found.push(m.index)
    const lineEnd = text.indexOf('\n', m.index)
    foundUntil = lineEnd === -1 ? Infinity : lineEnd
  }
  return found
}

/** For offsets asked in order: whether a downloader comes before the offset on its line (over backslash line ends). */
function downloadLines(text: string, downloads: number[]): (index: number) => boolean {
  const ends = [...text.matchAll(LINE_END)].map((m) => m.index)
  let download = -1
  let end = -1
  return (index) => {
    // The last downloader and the last line end before this offset; both lists are in order, like the offsets.
    while ((downloads[download + 1] ?? Infinity) < index) download++
    while ((ends[end + 1] ?? Infinity) < index) end++
    const last = downloads[download] ?? -1
    return last >= 0 && (ends[end] ?? -1) < last
  }
}

/** Whether the command after this pipe runs its input. */
function pipeRuns(text: string, pipe: RegExpExecArray): boolean {
  // An empty command (`||`, a pipe at the end), a pipe the first shell pattern already flags, or a shell named right
  // after the pipe needs no word reading: a megabyte of any of them stays fast.
  const at = pipe.index + pipe[0].length
  PIPE_TO_SH_AT.lastIndex = pipe.index
  if ('|;&'.includes(text.charAt(at) || '|') || PIPE_TO_SH_AT.test(text)) return false
  BARE_SHELL.lastIndex = at
  return BARE_SHELL.test(text) || runsInput(command(text, at))
}

/** The command after a pipe: up to the next `|`, `;`, `&` or line end outside quotes, backslash line ends as blanks. */
function command(text: string, from: number): string {
  let out = ''
  let quote = ''
  for (let i = from; i < text.length && i < from + COMMAND_MAX; i++) {
    const c = text.charAt(i)
    const joined = c === '\\' ? /^\\\r?\n/.exec(text.slice(i, i + 3)) : null
    if (joined) {
      out += ' '
      i += joined[0].length - 1
      continue
    }
    if (quote && c === quote) quote = ''
    else if (!quote && (c === '"' || c === "'")) quote = c
    else if (!quote && '|;&\n'.includes(c)) break
    out += c
  }
  return out
}

/** Words of a command, quotes kept, each with where it starts. */
const words = (cmd: string) => [...cmd.matchAll(/(?:[^\s'"]|'[^']*'?|"(?:[^"\\]|\\[\s\S])*"?)+/g)]
/** The program a word names: no quotes or subshell parentheses around it, no folder in front. */
const program = (word: string) => word.replace(/^[('"]+|[)'"]+$/g, '').replace(/^.*\//, '')

/** Whether a short or long option takes the next word as its value for this wrapper. */
function takesValue(word: string, letters: string): boolean {
  if (LONG_WITH_VALUE.test(word)) return true
  return /^-[a-zA-Z]+$/.test(word) && letters.includes(word.slice(-1))
}

/** Whether the command after a pipe runs what it reads: a shell, or an interpreter that takes its program from stdin. */
export function runsInput(cmd: string): boolean {
  const list = words(cmd)
  const seen = { wrapper: '', shell: false }
  for (let i = 0; i < list.length; i++) {
    const word = list[i]?.[0] ?? ''
    const name = program(word)
    if (name === '' || /^[A-Za-z_]\w*=/.test(word)) continue
    if (seen.wrapper && (word.startsWith('-') || /^\d/.test(word))) i += wrapperOption(word, seen)
    else if (WRAPPERS.has(name)) seen.wrapper = name
    else return runsProgram(name, cmd, list[i])
  }
  // `| su` or `| sudo -s` with no command runs a shell that reads the pipe.
  return seen.wrapper === 'su' || seen.shell
}

/** Notes a wrapper's option (`sudo -s` is a shell) and says how many words its value takes after it. */
function wrapperOption(word: string, seen: { wrapper: string; shell: boolean }): number {
  seen.shell ||= ['sudo', 'doas', 'su'].includes(seen.wrapper) && /^-[a-zA-Z]*[si]$/.test(word)
  return takesValue(word, WRAPPERS.get(seen.wrapper) ?? '') ? 1 : 0
}

/** Whether the program a pipe leads to runs its input: a shell, `tee >(...)` into one, or an interpreter on stdin. */
function runsProgram(name: string, cmd: string, at: RegExpExecArray | undefined): boolean {
  if (name === 'tee') {
    const sub = cmd.indexOf('>(')
    return sub !== -1 && runsInput(cmd.slice(sub + 2))
  }
  if (SHELLS.has(name)) return true
  return INTERPRETER.test(name) && at !== undefined && readsProgram(cmd.slice(at.index + at[0].length))
}

/** After an interpreter's name: options only, then `-` or nothing (stdin is the program), or a `-c` string that runs stdin. */
function readsProgram(rest: string): boolean {
  const list = words(rest).map((m) => m[0])
  let i = 0
  while (/^-[a-zA-Z][\w-]*$/.test(list[i] ?? '')) i++
  const next = list[i]
  if (next === undefined || next === '-' || /^[#)]/.test(next)) return true
  if (i === 0 || !/^["']/.test(next)) return false
  // Stdin named outside the string (`< /dev/stdin`) counts as before; inside it, only code that runs it does.
  const outside = list.filter((_, n) => n !== i).join(' ')
  return (
    READS_STDIN.test(outside) || runsStdinCode(next.slice(1, next.endsWith(next.charAt(0)) ? -1 : undefined))
  )
}

// The ways to read stdin as data, not code: `json.load(sys.stdin)`, `JSON.parse(require('fs').readFileSync(0))`.
const PARSES = [
  /\b(?:json\.loads?|yaml\.safe_load)\(\s*sys\.stdin(?:\.read\(\s*\))?\s*\)/g,
  /\brequire\(\s*['"](?:node:)?fs['"]\s*\)/g,
  /\bJSON\.parse\(\s*(?:\w+\.)?readFileSync\(\s*(?:0|['"]\/dev\/stdin['"])\s*(?:,\s*(?:['"][\w-]+['"]|\{[^}]*\})\s*)?\)\s*\)/g,
]
// Words that can run or reach code, and shell expansion inside the string. Any of them and the string fails.
const RUNS =
  /\b(?:exec\w*|eval|compile|execfile|Function|getattr|setattr|globals|locals|vars|breakpoint|importlib|subprocess|system|popen\w*|spawn\w*|fork|child_process|vm|runIn\w*|setTimeout|setInterval|setImmediate|Reflect|constructor|prototype|pickle|marshal|ctypes|open|input)\b|\bimport\s*\(|__|\$|`/
// The calls a string may make and still only print what it parsed. Keywords before a bracket are grouping, not calls.
const SAFE_CALLS = new Set(
  'print len str int float bool round abs sorted list dict tuple set min max sum any all enumerate zip range map filter join split strip get keys values items entries format dumps stringify log error write upper lower replace startswith endswith toString toFixed slice includes find forEach exit parse if in and or not for while return'.split(
    ' ',
  ),
)

/** Whether a `-c` or `-e` string that names stdin runs it: it does unless it only parses stdin and prints. */
function runsStdinCode(code: string): boolean {
  if (!READS_STDIN.test(code)) return false
  const left = PARSES.reduce((text, re) => text.replace(re, 'X'), code)
  if (READS_STDIN.test(left) || RUNS.test(left)) return true
  // A call on anything but a safe name (`x[k](...)`, `f()(...)`, `os.system(...)`) can run code.
  for (const m of left.matchAll(/([\w$]*)(['"\])]?)\s*\(/g)) {
    if (m[2] || (m[1] && !SAFE_CALLS.has(m[1]))) return true
  }
  return false
}
