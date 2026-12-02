// The shared reader used by main at ef0e1688. Keep it separate from the CLI fixture
// so the benchmark caches this module the same way it caches the candidate reader.

// An AC line: an optional list mark, checkbox and `auto`/`agent` tag, then AC-<id>, an optional (auto), a colon or dash,
// then the text. An "AC-1" in the middle of a sentence, or at its start with no colon, is a mention, not an AC.
const AC_START = /^[ \t]*(?:[-*+][ \t]+|\d+[.)][ \t]+)?(?:\[[ xX]\][ \t]*)?(?:[`*_]*(auto|agent)[`*_]*[ \t:·-]*)?[*_`]*AC-([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)(?![A-Za-z0-9])[*_`]*[ \t]*(?:[(\[](auto|agent)[)\]][*_`]*[ \t]*)?(?:[:：.—–-][ \t]*|(?=when\b))(.*)$/i;
const BLOCK_START = /^[ \t]*(?:#|[-*+][ \t]|\d+[.)][ \t])/;

// What the issue says itself: comments, fenced blocks and quotes are examples or someone else's words.
const FENCE = /^ {0,3}((`|~)\2{2,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1\2*[ \t]*$|(?![\s\S]))/gm;
const QUOTE = /^[ \t]*>.*$/gm;
const INDENTED = /^(?: {4}| {0,3}\t).*/;
const COMMENT = /<!--[\s\S]*?-->/g;
// The gate keeps main's headings. Readiness also recognizes hyphenated scope labels at the end of a heading or before a colon.
const SCOPE_HEADING = /^[ \t]*#{1,6}\s*(?:out of scope|not in scope|non-goals?)\b/i;
const READINESS_SCOPE_HEADING = /^[ \t]*#{1,6}\s*(?:(?:out of scope|not in scope|non-goals?)\b|out-of-scope(?=[ \t]*(?::|$)|[ \t]+#+[ \t]*$))/i;
// Indented code needs a blank line (or the start) before it. Otherwise it continues a paragraph or list item.
function startsIndentedCode(text, offset) {
  const lines = text.slice(0, offset).split("\n");
  lines.pop();
  while (lines.length && INDENTED.test(lines[lines.length - 1])) lines.pop();
  return lines.length === 0 || lines[lines.length - 1].trim() === "";
}
// A backtick run closes only on a run of the same length, and a code span ends at a blank line.
function codeSpanEnd(text, start) {
  let run = 1;
  while (text[start + run] === "`") run += 1;
  let i = start + run;
  while (i < text.length) {
    if (text[i] === "\n" && /^\n[ \t]*(?:\n|$)/.test(text.slice(i))) return -1;
    if (text[i] !== "`") { i += 1; continue; }
    let end = i;
    while (text[end] === "`") end += 1;
    if (end - i === run) return end;
    i = end;
  }
  return -1;
}
// Readiness reads the issue as Markdown: fences, indented code, quotes and comments are not the issue's own words.
function stripExamples(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (i === 0 || text[i - 1] === "\n") {
      const eol = text.indexOf("\n", i);
      const line = text.slice(i, eol < 0 ? text.length : eol);
      FENCE.lastIndex = i;
      const fence = FENCE.exec(text);
      const skip = fence?.index === i ? i + fence[0].length
        : (INDENTED.test(line) && startsIndentedCode(text, i)) || /^[ \t]*>/.test(line) ? i + line.length : -1;
      if (skip >= 0) { i = skip; continue; }
    }
    if (text[i] === "`") {
      const end = codeSpanEnd(text, i);
      let run = i;
      while (text[run] === "`") run += 1;
      const next = end < 0 ? run : end;
      out += text.slice(i, next);
      i = next;
    } else if (text.startsWith("<!--", i)) {
      const end = text.indexOf("-->", i + 4);
      i = end < 0 ? text.length : end + 3;
    } else {
      out += text[i];
      i += 1;
    }
  }
  return out;
}
/** Issue body with hidden examples removed. Readiness also strips indented code. */
export const plainIssueBody = (text, { readiness = false } = {}) => readiness
  ? stripExamples(text)
  : text.replace(COMMENT, "").replace(FENCE, "").replace(QUOTE, "");

/** The AC lines of a body, in order: { id, tag, text }. A wrapped line joins its AC; an "Out of scope" section has none. */
export function readAcs(body, options) {
  const acs = [];
  let current = null;
  let skipping = false;
  for (const line of plainIssueBody(body ?? "", options).split(/\r?\n/)) {
    if (/^[ \t]*#{1,6}\s/.test(line)) skipping = (options?.readiness ? READINESS_SCOPE_HEADING : SCOPE_HEADING).test(line);
    const start = skipping ? null : line.match(AC_START);
    if (start) {
      acs.push((current = { id: `AC-${start[2]}`, tag: (start[1] ?? start[3] ?? "").toLowerCase(), text: start[4] }));
    } else if (current && line.trim() && !BLOCK_START.test(line)) current.text += ` ${line.trim()}`;
    else current = null;
  }
  return acs.map((ac) => ({ ...ac, text: ac.text.replace(/^[\s*_`]+/, "").trim() }));
}
