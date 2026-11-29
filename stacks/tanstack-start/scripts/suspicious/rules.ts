// The suspicious-code rules (#838): code that hides what it does, or builds code at run time. Plain regular
// expressions, no model. A pattern never needs the text it flags to be valid code: a false negative is the
// risk, so a pattern matches loosely and a person clears a real use with an allow comment (scan.ts).
// Messages have no parentheses after a function name, so this file passes its own scan.

export type RuleId = 'dynamic-exec' | 'decode-then-run' | 'encoded-blob'
/** The language a pattern is limited to, by file extension or shebang. No `langs` means every scanned file; a file whose
 * language is unknown (a `.json`, a hook with no extension) gets every pattern of every language. */
export type Lang = 'js' | 'php' | 'py' | 'sh'

export interface Pattern {
  rule: RuleId
  message: string
  re: RegExp
  langs?: Lang[]
  /** Too loose for a file whose language is unknown (a `.yml`, a template): it runs only when the language is known. */
  known?: true
}

export const RULES: Record<RuleId, string> = {
  'dynamic-exec': 'builds or runs code at run time, or lets a request pick what to fetch or write',
  'decode-then-run': 'decodes data near code that runs, writes or loads it',
  'encoded-blob': 'holds a long encoded or escaped blob, or spells a word in escapes',
}

// Sizes the blob rules start at (docs/decisions/838-1.md).
export const BASE64_MIN = 256
export const BASE64_LINE_MIN = 48
export const HEX_STRING_MIN = 256
export const HEX_ARRAY_MIN = 32
export const ESCAPE_RUN_MIN = 16
export const WORD_ESCAPES_MIN = 4
export const OBFUSCATOR_NAMES_MIN = 5
export const SYMBOL_RUN_MIN = 200

// A first argument that is a plain string with nothing built into it: `"git status"`. A single or double quote holds
// no value in JavaScript or Python (a `$` is a letter); in PHP a double quote does (`"ls $dir"`). A backtick holds `${}`.
const END = String.raw`\s*[,)\]]`
const FIXED = String.raw`(?:'[^'\\\n]*'|"[^"\\\n]*"|` + '`[^`$\\\\]*`)' + END
const FIXED_PHP = String.raw`(?:'[^'\\\n]*'|"[^"\\\n$]*")` + END
// `(?!\s)` first: without it the engine gives back the space in front and reads the rest as not fixed.
const NOT_FIXED = `(?!\\s)(?!${FIXED})`
const NOT_FIXED_PHP = `(?!\\s)(?!${FIXED_PHP})`
// child_process.exec takes a string, so a call that starts with an array is somebody's own `exec` helper.
const NOT_FIXED_OR_LIST = String.raw`(?!\s)(?![\[]|${FIXED})`

// The child_process module named in a string: `'child_process'`, `"node:child_process"`.
const CP = String.raw`['"\`](?:node:)?child_process['"\`]`
const SHELL = String.raw`['"\`](?:ba|z|da|k|c)?sh['"\`]\s*,\s*\[\s*['"\`]-[a-z]*c['"\`]\s*,\s*`

// The gap between a name and its parenthesis is capped (#893): a lazy `[\s\S]*?` comment rescans the rest of the file from
// every `/*`, and a chain of comments can be split many ways. Every step moves forward, nothing backtracks into the gap,
// and a gap that goes past a cap is flagged as the call, so a call hidden behind a long gap is still found.
const GAP_COMMENT_MAX = 128
const GAP_SPACE_MAX = 64
const GAP_COMMENTS_MAX = 8

/** Spaces, block comments and line comments, which JavaScript and PHP allow between a name and its parenthesis (#899): up to
 * GAP_COMMENTS_MAX comments, each at most GAP_COMMENT_MAX long, with up to GAP_SPACE_MAX spaces around each. A block comment
 * ends at its first star-slash. A line comment (`//`, and `#` where `hash` is set: PHP) runs to the end of its line, or of
 * the text; the characters in it never include a line end, so each piece has one way to match. */
const gapBody = (hash: boolean) => {
  const mark = hash ? String.raw`(?://|#)` : '//'
  const line = String.raw`${mark}[^\n\r\u2028\u2029]{0,${GAP_COMMENT_MAX}}(?:[\n\r\u2028\u2029]|$)`
  const block = String.raw`/\*(?:(?!\*/)[\s\S]){0,${GAP_COMMENT_MAX}}\*/`
  return String.raw`\s{0,${GAP_SPACE_MAX}}(?:(?:${block}|${line})\s{0,${GAP_SPACE_MAX}}){0,${GAP_COMMENTS_MAX}}`
}
/** The gap matched once, with no way back into it (a lookahead holds its match): the longest gap within the caps. */
const gap = (id: string, hash = false) => String.raw`(?=(?<${id}>${gapBody(hash)}))\k<${id}>`
/** What ends a gap: the parenthesis, or another space or comment, which means a cap was hit (or a comment is unclosed). */
const afterGap = (hash = false) => String.raw`(?:\(|(?=\s|/\*|//${hash ? '|#' : ''}))`
const AFTER_GAP = afterGap()

/** A name whose letters may be `e` or `\u{65}` escapes: JavaScript reads `eval` as `eval`. */
const spelled = (word: string) =>
  [...word]
    .map((c) => {
      const hex = c.charCodeAt(0).toString(16).padStart(4, '0')
      return String.raw`(?:${c}|\\u${hex}|\\u\{0*${hex.replace(/^0+/, '')}\})`
    })
    .join('')

/** Run-time code: eval, Function, timers with a string, vm, shell strings, and PHP and Python likes. */
export const DYNAMIC: Pattern[] = [
  {
    rule: 'dynamic-exec',
    message: 'eval runs a string as code',
    re: new RegExp(
      String.raw`(?<![.\w$])${spelled('eval')}${gap('g1')}(?:\?\.${gap('g2')})?${AFTER_GAP}`,
      'gi',
    ),
  },
  {
    rule: 'dynamic-exec',
    message: 'eval runs a string as code',
    // PHP also ends a comment gap with `#`. The same message: a file that matches both reports one finding.
    re: new RegExp(String.raw`(?<![.\w$])${spelled('eval')}${gap('g1', true)}${afterGap(true)}`, 'gi'),
    langs: ['php'],
  },
  {
    rule: 'dynamic-exec',
    message: 'eval used as a value (call, apply, bind, a parenthesised call, an argument or an assignment)',
    // Targeted: a bare `eval` would flag comments that use the word. A `(`, `,` or `=` right beside it is code.
    re: /(?<![.\w$])eval\s*(?:\.\s*(?:call|apply|bind)\b|\)\s*\()|[\w$]\(\s*eval\s*[,)]|\[\s*eval\s*\]\s*\[|(?:=|\|\||&&|\?)\s*eval\s*(?:[;,)}\]:]|$)|:\s*eval\s*\}/gm,
  },
  {
    rule: 'dynamic-exec',
    message: 'eval through a global object',
    re: /\b(?:window|globalThis|self|global|top|parent|this)\s*\??\.\s*eval\b|\[\s*['"`]eval['"`]\s*\]/g,
  },
  {
    rule: 'dynamic-exec',
    message: 'a global object read with a computed name can reach eval or Function',
    re: /\b(?:window|globalThis|self|global)\s*\[\s*(?!['"`]\w+['"`]\s*\])/g,
    langs: ['js'],
  },
  {
    rule: 'dynamic-exec',
    message: 'the Function constructor builds code from a string',
    re: new RegExp(
      String.raw`\bnew\s+${spelled('Function')}(?![\w$])|(?<![.\w$])${spelled('Function')}${gap('g1')}${AFTER_GAP}|\b(?:window|globalThis|self|this)\s*\.\s*Function\b|\bReflect\s*\.\s*(?:apply|construct)\s*\(\s*(?:eval|Function)\b|(?<![.\w$])Function\s*\.\s*(?:call|apply|bind)\b(?!\.bind\(\s*(?!Function\b)[\w$]+\.prototype\b)|\bnew\s*\(\s*Function\b|[(,]\s*Function\s*\)\s*\(|\.\s*(?:then|catch|finally|map|forEach)\s*\(\s*Function\s*\)|(?:(?<![=!<>])=(?!=)(?<!\btype[ \t]+[\w$]+[ \t]*=)|\|\||&&|\?)\s*Function\s*(?:[;,)}\]:]|$)`,
      'gm',
    ),
    langs: ['js'],
  },
  {
    rule: 'dynamic-exec',
    message: 'a constructor reached through another constructor builds code from a string',
    re: /\.\s*constructor\s*\.\s*constructor\b|\.\s*constructor\s*\(\s*['"`]|\bconstructor\s*\[\s*['"`]constructor/g,
    langs: ['js'],
  },
  {
    rule: 'dynamic-exec',
    message: 'a timer given a string or the result of a call runs it as code',
    // A function literal, an arrow, `async` and `x.bind(...)` are callbacks; any other call may hand back a string.
    re: /\b(?:setTimeout|setInterval|setImmediate)\s*\(\s*(?:\\*['"`]|[\w$.]+\s*\+|(?!(?:function|async|await|new)\b)(?![\w$.]*\.bind\s*\()[\w$.]+\s*\()/g,
    langs: ['js'],
  },
  {
    rule: 'dynamic-exec',
    message: 'node:vm compiles or runs code from a string',
    re: /\.\s*(?:runInNewContext|runInThisContext|runInContext|compileFunction)\s*\(|\bvm\s*\.\s*(?:Script|SourceTextModule)\b|(?:require\s*\(\s*|from\s+|import\s+)['"](?:node:)?vm['"]/g,
    langs: ['js'],
  },
  {
    rule: 'dynamic-exec',
    message: 'a shell command built from a string',
    re: new RegExp(
      String.raw`(?<![.\w$])(?<!function\s|\b(?:pnpm|npm|yarn|bun|npx)\s+)(?:exec|execSync)\s*\(\s*${NOT_FIXED_OR_LIST}|\.\s*execSync\s*\(\s*${NOT_FIXED_OR_LIST}|\b(?:child_process|childProcess|cp)\s*\.\s*exec\s*\(\s*${NOT_FIXED_OR_LIST}|(?:require|import)\s*\(\s*${CP}\s*\)\s*\)?\s*\.\s*exec\s*\(\s*${NOT_FIXED_OR_LIST}|${SHELL}${NOT_FIXED}|\bshell\s*:\s*true\b`,
      'g',
    ),
    langs: ['js'],
  },
  {
    rule: 'dynamic-exec',
    message: 'code loaded from a data URI',
    re: /data:\s*(?:text|application)\/(?:x-)?(?:javascript|ecmascript)/gi,
  },
  { rule: 'dynamic-exec', message: 'PowerShell runs an encoded command', re: /-Encoded(?:Command)\b/gi },
  // PHP
  {
    rule: 'dynamic-exec',
    message: 'assert given a string (PHP before 8 runs it as code)',
    re: /\bassert\s*\(\s*(?:['"]|\$\w+\s*[,)])/gi,
    langs: ['php'],
  },
  {
    rule: 'dynamic-exec',
    message: 'create_function builds code from a string',
    re: /\bcreate_function\s*\(/gi,
    langs: ['php'],
  },
  {
    rule: 'dynamic-exec',
    message: 'preg_replace with the /e modifier runs the replacement as code',
    re: /\bpreg_replace\s*\(\s*(['"])(\W)[^'"\n]*?\2[imsxADSUXJu]*e[a-zA-Z]*\1/gi,
    langs: ['php'],
  },
  {
    rule: 'dynamic-exec',
    message: 'a shell command built from a string',
    re: new RegExp(
      String.raw`(?<![\w$>:])(?:system|shell_exec|passthru|popen|proc_open|pcntl_exec|exec)\s*\(\s*${NOT_FIXED_PHP}`,
      'gi',
    ),
    langs: ['php'],
    known: true,
  },
  {
    rule: 'dynamic-exec',
    message: 'a backtick command with a variable in it',
    re: /`[^`\n]*\$[^`\n]*`/g,
    langs: ['php'],
    known: true,
  },
  {
    rule: 'dynamic-exec',
    message: 'include or require of a remote, data or stream address',
    re: /\b(?:include|require)(?:_once)?\s*\(?\s*['"]?(?:data:|php:\/\/|https?:\/\/|ftp:\/\/|phar:\/\/|expect:\/\/)/gi,
    langs: ['php'],
  },
  {
    rule: 'dynamic-exec',
    message: 'a request value is called as a function',
    re: /\$_(?:GET|POST|REQUEST|COOKIE|FILES|SERVER)\s*\[[^\]]*\]\s*\(|\$\w+\s*\(\s*\$_(?:GET|POST|REQUEST|COOKIE)\b|\b(?:call_user_func(?:_array)?|array_map|array_filter|usort|uasort|uksort|array_walk|register_shutdown_function|ob_start)\s*\(\s*\$_(?:GET|POST|REQUEST|COOKIE)\b/gi,
    langs: ['php'],
  },
  {
    rule: 'dynamic-exec',
    message: 'a file or address the request names is fetched, written or opened (a dropper)',
    re: /\b(?:file_put_contents|copy|fwrite|fputs|fopen|file_get_contents|readfile|curl_init|curl_setopt|move_uploaded_file)\s*\([^;]*\$_(?:GET|POST|REQUEST|COOKIE)\b/gi,
    langs: ['php'],
  },
  // Python
  {
    rule: 'dynamic-exec',
    message: 'exec, compile or __import__ builds or loads code from a string',
    re: /(?<![.\w])(?:exec|compile|__import__)\s*\(/g,
    langs: ['py'],
    known: true,
  },
  {
    rule: 'dynamic-exec',
    message: 'a shell command built from a string',
    re: new RegExp(
      String.raw`\bos\s*\.\s*(?:system|popen)\s*\(\s*${NOT_FIXED}|\bshell\s*=\s*True\b|\bcommands\s*\.\s*getoutput\b`,
      'g',
    ),
    langs: ['py'],
  },
  {
    rule: 'dynamic-exec',
    message: 'the builtins module reaches exec and eval by name',
    re: /\b__builtins__\b|\bbuiltins\s*\.\s*(?:exec|eval)\b|\brunpy\s*\.\s*run_\w+/g,
    langs: ['py'],
  },
  {
    rule: 'dynamic-exec',
    message: 'loads code or objects that can run code',
    re: /\b(?:pickle|cPickle|marshal|dill)\s*\.\s*loads?\s*\(/g,
    langs: ['py'],
  },
  // Shell scripts and hooks (a `.husky` hook, a file with a shell shebang), and any file whose language is unknown.
  {
    rule: 'dynamic-exec',
    message: 'the shell runs a string as code (eval, or a pipe into a shell)',
    re: /(?<![.\w$-])eval\s+["'$`]|\|[ \t]*(?:sudo\s+)?(?:ba|z|da|k|a)?sh\b/g,
    langs: ['sh'],
  },
]

/**
 * Patterns for the names a file gives `child_process` (`import * as c`, `const child = require(...)`) or its `exec`
 * (`import { exec as run }`, `const { exec: run } = require(...)`): a call through one that is not a fixed command.
 */
export function execAliasPatterns(text: string): Pattern[] {
  if (!text.includes('child_process')) return []
  const modules = new Set<string>()
  const functions = new Set<string>()
  const load = String.raw`(?:from\s+${CP}|=\s*\(?\s*(?:await\s+)?(?:require|import)\s*\(\s*${CP}\s*\))`
  const binds: [RegExp, Set<string>][] = [
    [new RegExp(String.raw`\bimport\s+(?:\*\s+as\s+)?([\w$]+)\s+from\s+${CP}`, 'g'), modules],
    [
      new RegExp(String.raw`([\w$]+)\s*=\s*\(?\s*(?:await\s+)?(?:require|import)\s*\(\s*${CP}\s*\)`, 'g'),
      modules,
    ],
    [
      new RegExp(String.raw`import\s*\(\s*${CP}\s*\)\s*\.\s*then\s*\(\s*\(?\s*([\w$]+)\s*\)?\s*=>`, 'g'),
      modules,
    ],
    [
      new RegExp(String.raw`\{[^{}]*?\b(?:execSync|exec)\s*(?:as|:)\s*([\w$]+)[^{}]*\}\s*${load}`, 'g'),
      functions,
    ],
  ]
  for (const [re, names] of binds) for (const m of text.matchAll(re)) names.add(m[1] ?? '')
  const any = (names: Set<string>) =>
    `(?:${[...names].map((n) => n.replaceAll('$', String.raw`\$`)).join('|')})`
  const message = 'a shell command built from a string, called through a name for child_process or its exec'
  const found: Pattern[] = []
  if (modules.size)
    found.push({
      rule: 'dynamic-exec',
      message,
      langs: ['js'],
      re: new RegExp(
        String.raw`(?<![.\w$])${any(modules)}\s*\.\s*(?:execSync|exec)\s*\(\s*${NOT_FIXED_OR_LIST}`,
        'g',
      ),
    })
  if (functions.size)
    found.push({
      rule: 'dynamic-exec',
      message,
      langs: ['js'],
      re: new RegExp(String.raw`(?<![.\w$])${any(functions)}\s*\(\s*${NOT_FIXED_OR_LIST}`, 'g'),
    })
  return found
}

/** Calls that turn encoded text back into data. Alone they are fine; near a sink they are a decode-then-run chain. */
export const DECODERS: RegExp[] = [
  /(?<![.\w$])atob\s*\(|\b(?:window|self|globalThis)\s*\.\s*atob\b/g,
  // The encoding is the second argument. After `.toString` it is an encoder, which is fine.
  /\bBuffer\s*\.\s*from\s*\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*?,\s*['"`](?:base64(?:url)?|hex)['"`]\s*\)/g,
  /\bnew\s+Buffer\s*\(/g,
  /(?<![.\w$])unescape\s*\(|\bdecodeURIComponent\s*\(\s*escape\b/g,
  /\bString\s*\.\s*fromCharCode\s*\(|\bfromCodePoint\s*\(/g,
  /\b(?:inflate|inflateRaw|gunzip|unzip|brotliDecompress)(?:Sync)?\s*\(|\bpako\s*\.\s*(?:inflate|ungzip)|\bDecompressionStream\b/g,
  /\b(?:base64_decode|gzinflate|gzuncompress|gzdecode|str_rot13|convert_uudecode|hex2bin|bzdecompress|zlib_decode|openssl_decrypt|mcrypt_decrypt)\s*\(/gi,
  /\b(?:urlsafe_)?b(?:64|32|16)decode\b|\b[ab]85decode\b|\bdecodebytes\b|\bunhexlify\b|\ba2b_(?:base64|hex)\b|\bfromhex\s*\(|\bdecompress\s*\(|\bcodecs\s*\.\s*decode\s*\(/g,
  /\bFromBase64String\b|\bbase64\s+(?:-d|-D|--decode)\b/g,
]

/** What a decoded value is run, written or loaded by, besides every DYNAMIC pattern. The timer's arrow-function skip
 * reads parameters without a quote or backtick, so a string holding `)=>` is not taken for an arrow (#871). */
export const SINKS: RegExp[] = [
  /\bimport\s*\(\s*(?!['"`][^'"`$]*['"`]\s*\))/g,
  /\bnew\s+Worker\s*\(|\bdocument\s*\.\s*write(?:ln)?\s*\(|createElement\s*\(\s*['"`]script|\.\s*(?:innerHTML|outerHTML)\s*=/g,
  /\b(?:file_put_contents|fwrite|fputs|move_uploaded_file|tempnam|curl_exec|fsockopen|stream_socket_client)\s*\(/gi,
  /\b(?:include|require)(?:_once)?\s*\(?\s*\$/gi,
  /\b(?:writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|spawn|spawnSync|execFile|execFileSync|fork)\s*\(|(?<![.\w$])(?<!function\s)(?:execSync|exec)\s*\(|\.\s*execSync\s*\(|\b(?:setTimeout|setInterval|setImmediate)\s*\((?!\s*(?:async\s*(?:\([^()'"`]*\)\s*=>|function\b|[\w$]+\s*=>)|function\b|(?:\([^()'"`]*\)|[\w$]+)\s*=>))/g,
  /\bsubprocess\s*\.\s*\w+\s*\(/g,
]

/** Blobs and spelled words that are not one run of base64: the size patterns. */
export const BLOBS: Pattern[] = [
  {
    rule: 'encoded-blob',
    message: `a hex string of ${HEX_STRING_MIN} digits or more`,
    re: new RegExp(`(?<![0-9A-Za-z])[0-9a-fA-F]{${HEX_STRING_MIN},}(?![0-9A-Za-z])`, 'g'),
  },
  {
    rule: 'encoded-blob',
    message: `an array of ${HEX_ARRAY_MIN} hex bytes or more`,
    re: new RegExp(String.raw`(?:0x[0-9a-f]{2}\s*,\s*){${HEX_ARRAY_MIN - 1},}0x[0-9a-f]{2}`, 'gi'),
  },
  {
    rule: 'encoded-blob',
    message: `${ESCAPE_RUN_MIN} escaped characters in a row`,
    re: new RegExp(
      String.raw`(?:\\x[0-9a-f]{2}){${ESCAPE_RUN_MIN},}|(?:\\u[0-9a-f]{4}){${ESCAPE_RUN_MIN},}|(?:\\u\{[0-9a-f]{1,6}\}){${ESCAPE_RUN_MIN},}|(?:\\[0-7]{3}){${ESCAPE_RUN_MIN},}`,
      'gi',
    ),
  },
  {
    rule: 'encoded-blob',
    message: `${WORD_ESCAPES_MIN} escaped letters in a row: a word spelled so a search for it finds nothing`,
    re: new RegExp(
      String.raw`(?:\\x[4-7][0-9a-f]){${WORD_ESCAPES_MIN},}|(?:\\u00[4-7][0-9a-f]){${WORD_ESCAPES_MIN},}|(?:\\u\{[4-7][0-9a-f]\}){${WORD_ESCAPES_MIN},}|(?:\\1[0-7]{2}){${WORD_ESCAPES_MIN},}`,
      'gi',
    ),
  },
  {
    rule: 'encoded-blob',
    message: 'a word spelled with character codes',
    re: /\bfromCharCode\s*\(\s*(?:\d+\s*,\s*){3,}\d+|(?:\bchr\s*\(\s*(?:\d+|0x[0-9a-f]+)\s*\)\s*\.\s*){3,}\bchr\s*\(/gi,
  },
  // Output of the online JavaScript encoders, which has no `eval` or `Function` in it: JSFuck is only `[]()!+`, jjencode
  // is a `$` object with members like `$_$$` and `___`, aaencode is Japanese emoticon faces
  // made of halfwidth katakana marks (the text is read as latin1, so the pattern is their UTF-8 bytes).
  {
    rule: 'encoded-blob',
    message: 'JSFuck, jjencode or aaencode output: code written in a few symbols',
    re: new RegExp(
      String.raw`(?:[\[\]()!+]\s*){${SYMBOL_RUN_MIN},}|\{\s*___\s*:\s*\+\+\s*[$\w]+\s*,\s*\$\$\$\$\s*:|(?<![$\w])(?:[$\w]+\.[$_]{2,5}\s*\+\s*){6,}|\xEF\xBE\x9F(?:\xD0\x94|\xCF\x89|\xCE\x98)\xEF\xBE\x9F`,
      'g',
    ),
  },
]

/** Names an obfuscator writes: `_0x1a2b` in JavaScript, `$O0O0O0` in PHP. A run of them has no other use. */
export const OBFUSCATOR_NAMES = /\b_0x[0-9a-f]{3,8}\b|\$[O0o_]{6,}\b/gi
