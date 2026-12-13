// #1990: main's claims() at 18ed5664, before the reader moved into evidence-claims.mjs. Lines 127-235 of that
// evidence.mjs, unchanged but this header and the import's path. evidence-claims-split.test.mjs compares the live
// reader with it. Frozen: a later fix to the reader (#1975, #1982, #1983) replaces the comparison, never this copy.
import { hideComments } from "../../../.agents/skills/coordinate/scripts/html-comments.mjs";

// A line's indentation in columns, a tab reaching the next multiple of 4, as CommonMark counts it.
function columns(line) {
  let width = 0;
  for (const c of line) {
    if (c === " ") width += 1;
    else if (c === "\t") width += 4 - (width % 4);
    else break;
  }
  return width;
}

// A list item or footnote: its indented lines may be its own text, not code, and a fence in it ends with it.
const CONTAINER = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)|^ {0,3}\[\^[^\]]+\]:/;
// May start an HTML block, alone or in a list item or block quote, where GitHub opens no fence and no indented code:
// the first character past whitespace, `>`, list markers and digits is `<`.
const HTML_LIKE = /^[\s>*+\-\d.)]*</;
// What a hidden comment leaves for codeLines(): `<`, which places a line as the comment did, or a NUL where it may not
// (a comment over a line ending moves where GitHub's lines start; a backtick in one turns a fence opener into text).
const shapeOf = (comment) => (/[\r\n`]/.test(comment) ? "\0" : "<");
const CHECKS = /^\s*(?:[-*]\s+)?(?:\*\*)?Checks:(?:\*\*)?\s*$/i;

/** The lines GitHub surely shows as code (CommonMark 0.31, #1937): in a fence that opens and closes as GitHub's does
 * (a backtick opener's info has no backtick; a closer is a run at least as long of the same character, then only spaces
 * or tabs), or in indented code that no paragraph, list item or footnote can hold. Fail-closed (#1976): from the first
 * line it can't place, a NUL, a line that may start an HTML block or a fence opener a list item may hold, no line is code.
 * So does U+2028 or U+2029: a JavaScript `.` stops there, where GitHub reads on to the line end. */
function codeLines(lines) {
  let [fence, code, unsure] = [null, false, false];
  let [canIndent, afterBlank, container] = [true, true, false];
  return lines.map((line) => {
    if (/[\0\p{Zl}\p{Zp}]/u.test(line)) unsure = true;
    if (unsure) return false;
    if (fence) {
      if (/^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1].startsWith(fence)) [fence, canIndent] = [null, true];
      return true;
    }
    const blank = /^[ \t]*$/.test(line);
    if (code && (blank || columns(line) >= 4)) return true;
    code = false;
    if (blank) {
      [canIndent, afterBlank] = [true, true];
      return false;
    }
    if (CONTAINER.test(line)) container = true;
    else if (afterBlank && columns(line) < 2) container = false;
    const indented = canIndent && !container && columns(line) >= 4;
    [canIndent, afterBlank] = [/^ {0,3}#{1,6}(?:[ \t]|$)/.test(line), false];
    if (indented) return (code = true);
    const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    const opener = f && !(f[1][0] === "`" && f[2].includes("`"));
    if (HTML_LIKE.test(line) || (opener && container)) unsure = true;
    else if (opener) fence = f[1];
    return Boolean(fence);
  });
}

/** The fence lines of the reader before #1937, the floor claims() keeps: any run of three opens, any run as long of the
 * same character closes, whatever follows it. */
function looseFences(lines) {
  let fence = null;
  return lines.map((line) => {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      return true;
    }
    fence = f?.[1] ?? null;
    return Boolean(f);
  });
}

/** `[line, claim]` for each `-` or `*` item right under a `Checks:` line, to the first other line. A hidden line ends it. */
function collect(lines, hidden) {
  const found = [];
  let inList = false;
  lines.forEach((line, i) => {
    if (hidden[i]) inList = false;
    else if (CHECKS.test(line)) inList = true;
    else if (inList && /^\s*[-*]\s+\S/.test(line)) {
      // Only the list marker and wrapping backticks go: the rest is compared to the record exactly.
      const item = line.replace(/^\s*[-*]\s+/, "");
      found.push([i, /^`([^`]+)`$/.exec(item)?.[1] ?? item]);
    } else inList = false;
  });
  return found;
}

/** The `Checks:` commands of a pull request body. HTML comments are dropped first: a `<!--` that is surely code starts
 * none (#1928); any other hides to the next `-->` or the end. Lines end at LF, CRLF or a lone CR, as on GitHub. Two
 * readers run (#1937): one skips every line codeLines() places as code; the one before #1937 skips its own fence lines,
 * and its claims drop out only where every line they span is surely code. So a claim GitHub shows always counts. */
export function claims(body) {
  const text = hideComments(body, "");
  const lines = text.split(/\r\n?|\n/);
  // GitHub drops a byte order mark at the start, so a fence can open right after one.
  const shaped = hideComments(body, shapeOf).replace(/^\u{FEFF}/u, "").split(/\r\n?|\n/);
  // A comment between a lone CR and an LF leaves one line end in `text` and two in `shaped` (#1976), so the lines no
  // longer pair up and none is code. Hiding only ever joins a CR to an LF, so equal counts pair every line.
  const code = shaped.length === lines.length ? codeLines(shaped) : lines.map(() => false);
  const found = collect(lines, code);
  const loose = text.split(/\r?\n/);
  // Where each loose line starts among the lines above: each lone CR in it ends one more.
  const starts = [0];
  for (const line of loose) starts.push(starts.at(-1) + line.split("\r").length);
  for (const [i, claim] of collect(loose, looseFences(loose))) {
    if (!code.slice(starts[i], starts[i + 1]).every(Boolean)) found.push([starts[i], claim]);
  }
  return [...new Set(found.sort((a, b) => a[0] - b[0]).map(([, claim]) => claim))];
}
