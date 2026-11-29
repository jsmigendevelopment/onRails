// The `require` rule of the suspicious-code check (#882), apart from rules.ts to keep both files small. Same rules as
// there: a plain regular expression, loose on purpose. Messages have no parentheses after a function name, so this file
// passes its own scan.
import { type Pattern, spelled } from './rules.ts'

const NAME = spelled('require')
// What may come before the word: nothing that makes it a method (`loader.require` passes), or a global object whose
// `require` is the real one, read forward from that object's name so blanks or new lines before the dot cannot hide
// it (`process?.mainModule?.require`, `module .require`). A comma expression, `(0, require)`, is the bare function too.
const BEFORE = String.raw`(?<![\w$.])${NAME}|\b(?:module|mainModule|global|globalThis|window|self)\s*\??\.\s*${NAME}|\(\s*(?:0|void\s+0)\s*,\s*${NAME}\s*\)`
// One plain string and a closing parenthesis is a fixed module (a quote may be escaped: code inside a string).
const LITERAL = String.raw`(?:\\*'[^'\\\n]*\\*'|\\*"[^"\\\n]*\\*"|` + '`[^`$\\\\]*`)\\s*\\)'
// Text of Go's go.mod is not a call: a backslash and n, r or t right after the parenthesis is not JavaScript outside a
// string, and neither are a dotted path, a blank and a version (`golang.org/x/net v0.30.0`).
const GO_MOD = String.raw`\\[nrt]|(?:[\w~/-]+\.)+[\w~/-]+[ \t]+(?:v\d|\$\{)`
// What may come after: `.apply`, or `.call` unless a plain `this` and one plain string follow (`.call(null, 'x')`); a
// block comment, or a line comment on the same line or after a line end (real code never puts one between the name and
// its parenthesis, so this fails closed on a comment of any length, #884 round 3: prose that ends a line on the word and
// starts the next with `//` is flagged too, so the kit words such comments differently); or a parenthesis, optional
// chaining allowed, whose argument is not one plain string. `require()` in prose has nothing to load.
const AFTER = String.raw`(?:\s*\/\/|\s*(?:\.\s*apply\s*\(|\.\s*call\s*\((?!\s*[\w$.]*\s*,\s*${LITERAL})|\/\*|(?:\?\.\s*)?\(\s*(?=[^\s)])(?!${GO_MOD})(?!${LITERAL})))`

/** `require` given a module the code names at run time, in files known to be JavaScript. */
export const REQUIRE: Pattern[] = [
  {
    rule: 'dynamic-exec',
    message: 'require loads a module the code names at run time (a variable, a concatenation or a template)',
    // Every part is a forward match from a word, with no bounded lookbehind: a scan stays linear and padding of any
    // length between the parts is still read.
    re: new RegExp(`(?:${BEFORE})${AFTER}`, 'g'),
    langs: ['js'],
    known: true,
  },
]
