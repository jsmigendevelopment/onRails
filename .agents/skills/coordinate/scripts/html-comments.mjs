// HTML comments in a GitHub body that the reader never sees (#1925, #1928). A `<!--` that is surely code, in a code span
// matched on its line or in a fence GitHub closes the same way, starts nothing. Every other `<!--` hides to the next
// `-->` or the end. An allow-list scan: past the first character it can't vouch for, every `<!--` hides, as before #1925.
// exfil.mjs (`Allows:` lines) and evidence.mjs (`Checks:` claims) both read bodies through it.

// The end of a code span: the next run of exactly as many backticks on the same line, or -1.
function spanEnd(text, from, length) {
  const runs = /`+/g;
  runs.lastIndex = from;
  for (let run = runs.exec(text); run; run = runs.exec(text)) if (run[0].length === length) return runs.lastIndex;
  return -1;
}

// The characters the scan passes outside a code span (#1925): none starts a GitHub inline construct that can use up a
// backtick before code spans are read. Letters and digits, space and tab, and `. , ; ? ' " ( ) - _ /`: emphasis with
// `_` is resolved after code spans, quotes and parentheses mean something only after a `[`, and `-` and `.` start
// only block markers. Anything else, every control and every non-ASCII character too, ends the scan.
const SAFE = /^[A-Za-z0-9 \t.,;?'"()\-_/]$/;

/** One line outside any fence: where the scan stops, or -1 when every character is in a code span matched on this line
 * or is safe. It stops at a backtick run with no closer of the same length on the line (it may pair across lines), at
 * `www.` (a GFM autolink), at a `:` with anything but a space, a tab or the line's end after it (an autolink scheme), and
 * at any other character outside the safe set. */
function markupAt(text) {
  for (let i = 0; i < text.length; ) {
    if (text[i] === "`") {
      let length = 1;
      while (text[i + length] === "`") length += 1;
      const end = spanEnd(text, i + length, length);
      if (end < 0) return i;
      i = end;
    } else if (/^www\./i.test(text.slice(i, i + 4))) return i;
    else if (text[i] === ":" ? !/^[ \t]?$/.test(text[i + 1] ?? "") : !SAFE.test(text[i])) return i;
    else i += 1;
  }
  return -1;
}

/** How far into the body every `<!--` is surely code: in a code span on one line, or in a fence that opens at the start
 * of a line and closes as GitHub closes it. It stops where `markupAt` stops, at a fence it can't line up with GitHub's,
 * and at a lone carriage return: past that point GitHub may read markup or code it doesn't, so every `<!--` from there on
 * hides what follows, as before #1925. */
function codeUntil(body) {
  if (/\r(?!\n)/.test(body)) return 0;
  let at = 0;
  let fence = null;
  for (const line of body.split("\n")) {
    const text = line.replace(/\r$/, "");
    const open = /^(?:(`{3,})[^`]*|(~{3,}).*)$/.exec(text);
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(text);
      if (close?.[1].startsWith(fence)) fence = null;
    } else if (open) fence = open[1] ?? open[2];
    else if (/```|~~~/.test(text)) return at;
    else {
      const markup = markupAt(text);
      if (markup >= 0) return at + markup;
    }
    at += line.length + 1;
  }
  return body.length;
}

/** The body with each HTML comment the reader can't see replaced by `hide` (a string or a `replace` function). A `<!--`
 * that is surely code is kept as text; any other hides to the next `-->` or the end of the body. */
export function hideComments(body, hide) {
  const code = codeUntil(body);
  return body.slice(0, code) + body.slice(code).replace(/<!--[\s\S]*?(?:-->|$)/g, hide);
}
