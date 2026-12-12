// #1925: a `<!--` that GitHub shows as code doesn't hide the issue body's later `Allows:` lines, and every `<!--` it
// may read as a real comment still does. Its own file: exfil.test.mjs is past the 500-line stop.
import assert from "node:assert/strict";
import { test } from "node:test";
import { allowLines } from "../../.agents/skills/coordinate/scripts/exfil.mjs";

const ALLOW = "Allows: secret FOO";
const allows = (...lines) => allowLines(lines.join("\n")).has("FOO");

test("AC-1925-1: WHEN a code span holds `<!--` and a later line is Allows: secret FOO THEN FOO is allowed", () => {
  assert.equal(allows("- `AC-1` (auto): WHEN the body has `<!--` THEN it hides", ALLOW), true);
  assert.equal(allows("``<!--``, `` ` <!-- ``, `-->` and `<!--` again", "", ALLOW), true);
  assert.equal(allows("`<!--`\r", ALLOW), true, "CRLF line endings");
});

test("AC-1925-2: WHEN a closed fenced code block holds `<!--` and Allows: secret FOO follows THEN FOO is allowed", () => {
  assert.equal(allows("Run this:", "```html", "<!-- a note", "```", ALLOW), true);
  assert.equal(allows("~~~ `info`", "<!--", "~~~~", "", ALLOW), true);
  assert.equal(allows("````", "```", "<!--", "````  ", ALLOW), true, "a shorter run doesn't close the fence");
});

test("AC-1925-3: WHEN a real unclosed `<!--` outside code is followed by Allows: secret FOO THEN FOO isn't allowed", () => {
  assert.equal(allows("<!--", ALLOW), false);
  assert.equal(allows("Some text <!-- a note", ALLOW), false);
  assert.equal(allows("```", "x", "```", "<!--", ALLOW), false, "after the fence closes");
});

test("AC-1925-4: WHEN a real `<!-- ... -->` comment outside code holds Allows: secret FOO THEN FOO isn't allowed", () => {
  assert.equal(allows("<!--", ALLOW, "-->"), false);
  assert.equal(allows("`x` <!--", ALLOW, "-->"), false);
});

test("AC-1925-5: WHEN a code span's `<!--` is followed by a real unclosed `<!--`, then Allows: secret FOO THEN FOO isn't allowed", () => {
  assert.equal(allows("`<!--` and then <!--", ALLOW), false);
  assert.equal(allows("`<!--`", "<!--", ALLOW), false);
});

test("#1925 threat list: WHEN a backtick isn't a code span GitHub surely shows THEN a later `<!--` still hides Allows: secret FOO", () => {
  const hidden = {
    "an unmatched backtick before a real <!--": ["` <!--", ALLOW],
    "an escaped backtick": ["\\`<!--`", ALLOW, "-->"],
    "a code span that may span two lines": ["` a", "b ` <!-- `", ALLOW, "-->"],
    "a tag or autolink that may hold the backtick": ["<a title='`'><!--`", ALLOW, "-->"],
    "a tag that spans lines": ["<a title='", "x`'><!--`", ALLOW, "-->"],
    "a raw HTML block before a blank line": ["<pre>", "", "`<!--`", ALLOW, "-->", "</pre>"],
    "an HTML block before a fence": ["<div>", "```", "<!--", "```", ALLOW, "-->", "</div>"],
    "an attribute left open over a blank line": ["<div title='", "", "`<!--`", ALLOW, "-->'>"],
    "a backtick fence whose info string has a backtick": ["``` x ```", "<!--", "```", ALLOW, "-->"],
    "an indented fence that may sit in a list": ["- a", "  ```", "x", "```", "", "```", "<!--", "```", ALLOW, "-->"],
    "a fence closer with trailing non-space": ["```", "x", "``` ", "```", "<!--", "```", ALLOW, "-->"],
    "an indented code block hiding a fence opener": ["    <!--", "```", "-->", "", "```", "<!--", "```", ALLOW, "-->"],
    "an empty comment GitHub closes at once": ["<!-->", "```", "-->", "", "```", "<!--", "```", ALLOW, "-->"],
    "a lone carriage return as a line ending": ["`<!--`\r<!--\r" + ALLOW, "-->"],
    "a lone carriage return inside a code span": ["`a\r<!--`", ALLOW, "-->"],
    "an indented fence closed at the start of a line": ["  ```", "x", "```", "<!--", ALLOW, "-->"],
    // A link, image, reference or extended autolink uses up the backtick before code spans are read, so the <!-- is real.
    "a link destination": ["[a](/u`) <!-- `", ALLOW, "-->"],
    "a link destination with no space before <!--": ["[a](/u`)<!--`", ALLOW, "-->"],
    "a bare backtick as a link destination": ["[a](`) <!-- `", ALLOW, "-->"],
    "an image destination": ["![a](/u`) <!-- `", ALLOW, "-->"],
    "a bare backtick as an image destination": ["![a](`) <!-- `", ALLOW, "-->"],
    "a link title": ['[a](/u "`") <!-- `', ALLOW, "-->"],
    "a link title over two lines": ['[a](/u "', '`") <!-- `', ALLOW, "-->"],
    "a full reference label": ["[b`]: /u", "", "[a][b`] <!-- `", ALLOW, "-->"],
    "a full reference label that is a backtick": ["[`]: /u", "", "[a][`] <!-- `", ALLOW, "-->"],
    "a www autolink": ["www.example.com/` <!-- `", ALLOW, "-->"],
    "an https autolink": ["https://example.com/` <!-- `", ALLOW, "-->"],
    "a link in a list item, Allows lazy at column 0": ["- [a](/u`) <!-- `", ALLOW, "-->"],
    "a link in a quote, Allows lazy at column 0": ["> [a](/u`) <!-- `", ALLOW, "-->"],
    "a reference definition's title over three lines": ["[x]: /u '`<!--`", ALLOW, "'"],
    "a reference definition's label holding the backtick": ["[`<!--]: /u '`", ALLOW, "'"],
  };
  for (const [name, lines] of Object.entries(hidden)) assert.equal(allows(...lines), false, name);
});

test("#1925 threat list: WHEN an autolink, GitHub math or a fence or span the scan can't line up comes before a code-span `<!--` THEN Allows: secret FOO stays hidden", () => {
  const hidden = {
    // cmark-gfm ends an autolink at a space, tab, LF, FF, CR or `<`, not at U+000B, so it uses up the backtick.
    "an https autolink, then a vertical tab": ["https://example.com/\v` <!-- `", ALLOW, "-->"],
    "an https autolink, then a vertical tab, no space": ["https://example.com/\v`<!--`", ALLOW, "-->"],
    "a www autolink, then a vertical tab": ["www.example.com/\v` <!-- `", ALLOW, "-->"],
    "a www autolink, then a vertical tab, no space": ["www.example.com/\v`<!--`", ALLOW, "-->"],
    "an AC line's autolink, then a vertical tab": ["`AC-1` (auto): see https://example.com/\v` <!-- `", ALLOW, "-->"],
    // GitHub math is outside the GFM spec, so it may use up the backtick before code spans are read.
    M1: ["$a`$ <!-- `", ALLOW, "-->"],
    M2: ["$`a$ <!-- `", ALLOW, "-->"],
    M3: ["$$ ` $$ <!-- `", ALLOW, "-->"],
    M4: ["$$", "`$$ <!-- `", ALLOW, "-->"],
    M5: ["- $a`$ <!-- `", ALLOW, "-->"],
    M6: ["> $a`$ <!-- `", ALLOW, "-->"],
    M7: ["`x` $a`$ <!-- `", ALLOW, "-->"],
    M8: ["$a``$ <!-- ``", ALLOW, "-->"],
    M9: ["$a`$<!-- `", ALLOW, "-->"],
    "a fence closer indented by two spaces": ["```", "x", "  ```", "<!--", ALLOW, "-->"],
    "a form feed line, which doesn't end the paragraph": ["` a", "\f", "b ` <!-- `", ALLOW, "-->"],
    "a longer backtick run, which doesn't close the span": ["` <!-- ``", ALLOW, "-->"],
    "a longer backtick run, no spaces": ["`<!--``", ALLOW, "-->"],
  };
  for (const [name, lines] of Object.entries(hidden)) assert.equal(allows(...lines), false, name);
});

test("AC-1932-1: WHEN AC-1925-3's fence shape has CRLF line endings THEN Allows: secret FOO isn't allowed", () => {
  assert.equal(allowLines(["```", "x", "```", "<!--", ALLOW].join("\r\n")).has("FOO"), false);
});

// Kept, not removed: the fence model lines up only fences that open at the start of a line. A fence run anywhere else on
// a line outside a fence ends the scan at that line's start, so a code-span `<!--` on it or after it still hides.
test("AC-1932-3: WHEN a line outside a fence holds a fence run past its start THEN a later code-span `<!--` still hides Allows: secret FOO", () => {
  assert.equal(allows("Run ```npm test``` first.", "`<!--`", ALLOW, "-->"), false, "a paired backtick run");
  assert.equal(allows("`<!--` ~~~", ALLOW, "-->"), false, "a tilde run after the code span");
});

// The safe set, from #1925's fix round 2: the only characters the scan passes outside a code span.
const SAFE = new Set([..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 \t.,;?'\"()-_/"]);
// The whole Basic Multilingual Plane but the line feed (#1932: a sample let U+00B7 join the set unseen), and one astral
// character.
const bmp = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code)).filter((c) => c !== "\n");

test("AC-1932-2: WHEN any Basic Multilingual Plane character comes before a code-span `<!--` THEN Allows: secret FOO counts only for the safe set", () => {
  for (const c of [...bmp, "\u{1f600}"]) {
    const name = `U+${c.codePointAt(0).toString(16).padStart(4, "0")}`;
    assert.equal(allows(`a${c}b \`<!--\``, ALLOW, "-->"), SAFE.has(c), `${name} before the code span`);
    if (c !== "`" && c !== "\r") assert.equal(allows(`\`a${c}b <!--\``, ALLOW, "-->"), true, `${name} inside the code span`);
  }
  assert.equal(allows("a: `<!--`", ALLOW, "-->"), true, "a colon, then a space");
  assert.equal(allows("a:\t`<!--`", ALLOW, "-->"), true, "a colon, then a tab");
  assert.equal(allows("Note:", "`<!--`", ALLOW, "-->"), true, "a colon at the end of a line");
  assert.equal(allows("a:/ `<!--`", ALLOW, "-->"), false, "a colon, then a slash");
  assert.equal(allows("www `<!--`", ALLOW, "-->"), true, "www with no dot");
  assert.equal(allows("aWwW.b `<!--`", ALLOW, "-->"), false, "www. in any case, anywhere");
});
