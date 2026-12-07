// Extra readings of a hunk for the `encoded` family (#1630), split from exfil-guarded.mjs for size. Each returns a text
// of the same length, line for line, that JavaScript's rules read beside the hunk itself; every finding is kept.

// An attribute (a name, then `=` and a value), or one character. Sticky, and a quoted value runs to its closing quote
// or the end, so each character is read once however the text is shaped.
const ATTRIBUTE = /([A-Za-z_:][-\w:.]*)(?:[ \t\n]*=[ \t\n]*(?:"([^"]*)"?|'([^']*)'?|([^\s"'=<>`]+)))?|[\s\S]/dy;
// Named references that stand for a character code can use. No named reference stands for an ASCII letter.
const NAMED = {
  quot: '"', apos: "'", grave: "`", lpar: "(", rpar: ")", lsqb: "[", rsqb: "]", lbrack: "[", rbrack: "]", lcub: "{",
  rcub: "}", lbrace: "{", rbrace: "}", period: ".", comma: ",", colon: ":", semi: ";", plus: "+", sol: "/", bsol: "\\",
  lowbar: "_", dollar: "$", excl: "!", equals: "=", num: "#", percnt: "%", amp: "&", lt: "<", gt: ">", ast: "*",
  midast: "*", quest: "?", vert: "|", verbar: "|", Hat: "^", Tab: "\t", NewLine: "\n", nbsp: " ",
};
const REFERENCE = /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z]{2,8}));?/g;
const TERMINATOR = /[\n\r\u2028\u2029]/g;
const URL_SCHEME = /^(?:javascript|vbscript):/;
/** A `-->` after a block comment's end: a close comment one pass can't place, so it is a finding itself (#1630). */
export const CLOSE_AFTER_COMMENT = /\*\/[ \t]*-->/g;

/** A character reference's character, or the reference itself when it isn't one code can use. */
function character(all, decimal, hex, name) {
  const code = decimal ? Number(decimal) : hex ? parseInt(hex, 16) : null;
  if (code !== null) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
  return NAMED[name] ?? all;
}

/** A line as a browser hands it to the script: references decoded, and with `url` its %XX escapes too, padded with
 * spaces to the line's length so a finding keeps its line. A decoded line break can end a `//` comment, so where one
 * appears the line's `//` are blanked and read as code (fail closed). */
function decodeLine(line, url) {
  let out = line.replace(REFERENCE, character);
  if (url) out = out.replace(/%([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  if (/[\n\r\u2028\u2029]/.test(out)) out = out.replace(TERMINATOR, " ").replace(/\/\//g, "  ");
  return out.length < line.length ? out + " ".repeat(line.length - out.length) : out.slice(0, line.length);
}

/** True when an attribute's value, as a browser reads it, is a script URL. */
const scriptUrl = (value) => URL_SCHEME.test(value.replace(REFERENCE, character).replace(/[\x00-\x20]/g, "").toLowerCase());

/** The `on…` handler values and script-URL values of an HTML or SVG hunk, decoded, the rest blanked (#1630). Quotes
 * are read the way a browser reads a tag's attributes, wherever they are. */
export function handlers(text) {
  const out = text.replace(/[^\n]/g, " ").split("");
  for (let at = 0; at < text.length;) {
    ATTRIBUTE.lastIndex = at;
    const m = ATTRIBUTE.exec(text);
    const group = [2, 3, 4].find((i) => m[i] !== undefined);
    if (group) {
      const value = m[group], handler = /^on/i.test(m[1]);
      if (handler || scriptUrl(value)) {
        const [start] = m.indices[group];
        const decoded = value.split("\n").map((line) => decodeLine(line, !handler)).join("\n");
        for (let i = 0; i < decoded.length; i++) out[start + i] = decoded[i];
      }
    }
    at += m[0].length;
  }
  return out.join("");
}

/** The text with JavaScript's HTML-like comments as line comments (#1630): `<!--` anywhere, and `-->` with only space
 * before it on its line. blank() still decides what is code, so a comment opener inside a string stays string. */
export function htmlComments(text) {
  return text.replace(/<!--/g, " // ").replace(/^([ \t]*)-->/gm, "$1 //");
}
