// The shell, Ruby and Perl rules of the suspicious-code check (#838, #882), apart from rules.ts to keep both files small.
// Same rules as there: plain regular expressions, no model, loose on purpose. Messages have no parentheses after a function
// name, so this file passes its own scan.
import type { Pattern } from './rules.ts'
import { downloadPipes, PIPE_TO_SH } from './shell-pipe.ts'

// One message for every shell pattern: a line that two of them match is one finding, not two.
const SHELL_RUNS =
  'the shell runs a string as code (eval, a pipe into a shell or interpreter, or a download run as a script)'
// A shell by name (`fish` is `fi` and `sh`).
const SH = String.raw`(?:(?:ba|z|da|k|a|c|tc|fi)?sh|pwsh|powershell)`

/** Shell scripts and hooks, and any file whose language is unknown; then Ruby and Perl. */
export const SHELL_RUBY_PERL: Pattern[] = [
  // Shell scripts and hooks (a `.husky` hook, a file with a shell shebang), and any file whose language is unknown.
  {
    rule: 'dynamic-exec',
    message: SHELL_RUNS,
    re: new RegExp(String.raw`(?<![.\w$-])eval\s+["'$\x60]|${PIPE_TO_SH}`, 'g'),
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
    // A pipe (`|` or `|&`, with the command on the next line too) from a `curl` or `wget` anywhere before it on the line
    // (or over a backslash line end) into a shell (also through sudo, env, su, xargs, busybox, a subshell or
    // `tee >(...)`, or by path), or into python, perl, ruby, node, php, lua, bun or deno reading its program from stdin
    // (`python3 -`, `node`, or a `-c` string that runs stdin). Code, not a regular expression: shell-pipe.ts.
    re: downloadPipes,
    langs: ['sh'],
  },
  {
    rule: 'dynamic-exec',
    message: SHELL_RUNS,
    // A shell, `source` or a lone dot run on a download by process substitution (also `bash < <(...)`), a here-string
    // or command substitution. The dot form starts a command (a line, or after `;`, `&`, `|`, `(`, `then` or `do`):
    // `./x`, `a.b` and `cat . <(...)` pass. The lookbehind comes after the dot, so it runs only at a dot, back over its blanks.
    re: new RegExp(
      String.raw`(?:\b(?:${SH}|source)|\.(?<=(?:^|[\n;&|({!]|\b(?:then|do|else))[ \t]*\.))[ \t]+(?:-\w+[ \t]+)*(?:<<<[ \t]*["']?(?:\$\(|\x60)|(?:<[ \t]*)?<\(|["']?(?:\$\(|\x60))[ \t]*(?:curl|wget)\b`,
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
    // Five single delimiters, or a bracket pair for each part (`s{a}{b}ee`, `s(a)(b)ee`, `s<a><b>ee`, `s[a][b]ee`);
    // each part up to 120 characters on one line, and no bracket of its own kind inside a bracketed part.
    re: /\bs([/|#!,])(?:(?!\1)[^\n\\]|\\.){0,120}?\1(?:(?!\1)[^\n\\]|\\.){0,120}?\1[a-z]*ee[a-z]*\b|(?<![$@%&\w])s(?:\{[^{}\n]{0,120}\}\s*\{[^{}\n]{0,120}\}|\([^()\n]{0,120}\)\s*\([^()\n]{0,120}\)|<[^<>\n]{0,120}>\s*<[^<>\n]{0,120}>|\[[^[\]\n]{0,120}\]\s*\[[^[\]\n]{0,120}\])[a-z]*ee[a-z]*\b/g,
    langs: ['pl'],
    known: true,
  },
]
