// The shell, Ruby and Perl rules of the suspicious-code check (#838, #882), apart from rules.ts to keep both files small.
// Same rules as there: plain regular expressions, no model, loose on purpose. Messages have no parentheses after a function
// name, so this file passes its own scan.
import type { Pattern } from './rules.ts'

// One message for every shell pattern: a line that two of them match is one finding, not two.
const SHELL_RUNS =
  'the shell runs a string as code (eval, a pipe into a shell or interpreter, or a download run as a script)'
// What may stand between a pipe and a shell: `sudo -E`, `env`, `/usr/bin/env`.
const WRAPPER = String.raw`(?:(?:\/[\w./-]*\/)?(?:sudo|doas|env|command|exec|nohup|su|busybox|xargs|setsid|nice|time|timeout|stdbuf)\b[^\n|;&]*?[ \t]+)?`

// A shell by name (`fish` is `fi` and `sh`), and what a pipe may lead to besides one: a subshell, or `tee >(...)`.
const SH = String.raw`(?:(?:ba|z|da|k|a|c|tc|fi)?sh|pwsh|powershell)`
const SUBSHELL = String.raw`(?:(?:tee\b[^\n|;&(]*?)?>?\([ \t]*)?`
// An interpreter that is not a shell reads the program from stdin when it is given `-`, or nothing, or a `-c` string
// that reads stdin.
const STDIN_INTERPRETER = String.raw`(?:python[\d.]*|perl|ruby|node|php|lua|bun|deno)\b(?:(?=(?:[ \t]+-[a-zA-Z][\w-]*)*[ \t]*(?:-(?![\w-])|\r?$|[;&)#]))|[ \t]+-[a-zA-Z]+[ \t]+["'][^\n]{0,200}?(?:stdin|STDIN|\/dev\/(?:fd\/0|stdin)|readFileSync\(\s*0))`

/** Shell scripts and hooks, and any file whose language is unknown; then Ruby and Perl. */
export const SHELL_RUBY_PERL: Pattern[] = [
  // Shell scripts and hooks (a `.husky` hook, a file with a shell shebang), and any file whose language is unknown.
  {
    rule: 'dynamic-exec',
    message: SHELL_RUNS,
    re: /(?<![.\w$-])eval\s+["'$`]|\|[ \t]*(?:sudo\s+)?(?:ba|z|da|k|a)?sh\b/g,
    langs: ['sh'],
  },
  {
    rule: 'dynamic-exec',
    message: SHELL_RUNS,
    re: /(?<![\w$./-])eval[ \t]+[^\s#;&|=)]/g,
    langs: ['sh'],
    known: true,
  },
  {
    rule: 'dynamic-exec',
    message: SHELL_RUNS,
    // The pipe (`|` or `|&`, with the shell on the next line too) leads to a shell (also through sudo, env, su, xargs,
    // busybox, a subshell or `tee >(...)`, or by path), or to python, perl, ruby, node, php, lua, bun or deno reading
    // stdin (`python3 -`, `node`, or a `-c` string that reads stdin): `| python3 -m json.tool` names a module and
    // passes. A curl or wget up to 1,000 characters back on the line (or over a backslash line end) makes it a
    // download. The lookbehind comes second so it runs only at a pipe that leads to an interpreter, not at every
    // character.
    re: new RegExp(
      String.raw`(?=\|&?[ \t\r]*(?:\\?\n[ \t\r]*)*${SUBSHELL}${WRAPPER}(?:\/[\w./-]*\/)?(?:${SH}\b|${STDIN_INTERPRETER}))(?<=\b(?:curl|wget)\b(?:\\\r?\n|[^\n]){0,1000})\|`,
      'gm',
    ),
    langs: ['sh'],
  },
  {
    rule: 'dynamic-exec',
    message: SHELL_RUNS,
    // A shell, `source` or a lone dot run on a download by process substitution (also `bash < <(...)`), a here-string
    // or command substitution. `(?<![\w.])` keeps `./x` and `a.b` out of the dot form.
    re: new RegExp(
      String.raw`(?:\b(?:${SH}|source)|(?<![\w.])\.)[ \t]+(?:-\w+[ \t]+)*(?:<<<[ \t]*["']?(?:\$\(|\x60)|(?:<[ \t]*)?<\(|["']?(?:\$\(|\x60))[ \t]*(?:curl|wget)\b`,
      'g',
    ),
    langs: ['sh'],
  },
  // Ruby and Perl (#882). A block is not a string: `instance_eval { }` and Perl's `eval { }` pass.
  {
    rule: 'dynamic-exec',
    message: 'Ruby eval, instance_eval, class_eval or module_eval runs a string as code',
    re: /(?<![\w$@])(?:eval|(?:instance|class|module)_eval)\b(?!\s*(?:\{|do\b|\(?\s*&|:|=>))|[:"']\s*(?:eval|(?:instance|class|module)_eval)\b/g,
    langs: ['rb'],
    known: true,
  },
  {
    rule: 'dynamic-exec',
    message: 'Perl eval runs a string as code',
    re: /(?<![\w$@%&>{-])eval\b(?!\s*(?:\{|=>|\}))/g,
    langs: ['pl'],
    known: true,
  },
  {
    rule: 'dynamic-exec',
    message: 'Perl s///ee runs the replacement as code',
    re: /\bs([/|#!,])(?:(?!\1)[^\n\\]|\\.){0,120}?\1(?:(?!\1)[^\n\\]|\\.){0,120}?\1[a-z]*ee[a-z]*\b/g,
    langs: ['pl'],
    known: true,
  },
]
