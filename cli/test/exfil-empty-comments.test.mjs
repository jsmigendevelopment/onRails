// #1933: the exact empty comments `<!-->` and `<!--->` close at once (CommonMark 0.31), so an `Allows:` line after one
// is shown and counts. Every other `<!--` still hides to the next `-->` or the end of the body.
import assert from "node:assert/strict";
import { test } from "node:test";
import { allowLines } from "../../.agents/skills/coordinate/scripts/exfil.mjs";

const ALLOW = "Allows: secret FOO";
const allows = (...lines) => allowLines(lines.join("\n")).has("FOO");

test("AC-1933-1: WHEN a line `<!-->` is followed by Allows: secret FOO THEN FOO is allowed", () => {
  assert.equal(allows("<!-->", ALLOW), true);
  assert.equal(allowLines(["<!-->", ALLOW].join("\r\n")).has("FOO"), true, "CRLF line endings");
});

test("AC-1933-2: WHEN a line `<!--->` is followed by Allows: secret FOO THEN FOO is allowed", () => {
  assert.equal(allows("<!--->", ALLOW), true);
  assert.equal(allowLines(["<!--->", ALLOW].join("\r\n")).has("FOO"), true, "CRLF line endings");
});

test("AC-1933-3: WHEN a real unclosed `<!--` precedes Allows: secret FOO THEN FOO isn't allowed", () => {
  assert.equal(allows("<!--", ALLOW), false);
  assert.equal(allows("Some text <!-- a note", ALLOW), false);
  assert.equal(allows("<!-->", "<!-- a note", ALLOW), false, "after an empty comment");
  assert.equal(allows("<!--->", "x", "<!--", ALLOW), false, "after the other empty comment");
});

test("#1933 attack: WHEN a `<!--` is only like an empty comment THEN Allows: secret FOO still hides", () => {
  const hidden = {
    "a space before the >": ["<!-- >", ALLOW],
    "a dash and a space before the >": ["<!-- ->", ALLOW],
    "text between the dashes and the >": ["<!---x>", ALLOW],
    "four dashes and no >": ["<!----", ALLOW],
    "an escaped opener": ["\\<!--", ALLOW],
    "Allows on the empty comment's line": ["<!-->" + ALLOW],
    "Allows on the other empty comment's line": ["<!---> " + ALLOW],
    "a lone carriage return after the empty comment": ["<!-->\r" + ALLOW],
    "a real comment that the empty comment's --> closes": ["<!--", ALLOW, "<!-->"],
    "a real comment that the other empty comment's --> closes": ["<!-- a", ALLOW, "<!--->"],
    "a real unclosed comment after both empty forms": ["<!-->", "<!--->", "<!--", ALLOW],
    "a real unclosed comment on the empty comment's line": ["<!--> <!--", ALLOW],
    "a real comment closed past Allows, after an empty comment": ["<!--> x <!-- y", ALLOW, "-->"],
    "an escaped empty comment": ["\\<!-->", ALLOW],
  };
  for (const [name, lines] of Object.entries(hidden)) assert.equal(allows(...lines), false, name);
});

test("#1933 attack: WHEN an empty comment sits where the code scan can't vouch for it THEN Allows: secret FOO hides", () => {
  const hidden = {
    "a script block": ["<script>", "<!-->", ALLOW, "</script>"],
    "a reference definition's title": ["[x]: /u '<!-->", ALLOW, "'"],
    "a tag's attribute value": ["<a title='<!-->", ALLOW, "'>x</a>"],
    "an inline link title": ['[a](/u "<!-->', ALLOW, '")'],
    "a code span across lines": ["`x <!-->", ALLOW, "-->`"],
    "a code span across lines, the empty comment first": ["`<!-->", ALLOW, "`"],
    "a double-backtick code span across lines": ["``<!-->", ALLOW, "``"],
    "a block quote's lazy code span": ["> `x <!-->", ALLOW, "`"],
    "an empty comment, then a code span across lines": ["<!--> `x", ALLOW, "`"],
    "an empty comment inline, then a code span across lines": ["x <!--> `y", ALLOW, "`"],
    "a raw pre block": ["<pre>", "<!-->", ALLOW, "</pre>"],
    "a raw code block": ["<code>", "<!-->", ALLOW, "</code>"],
    "a list item's fence, then a fence at column 0": ["- a", "", "  ```", "  <!-->", "```", ALLOW, "```"],
    "a fence on the empty comment's line": ["<!-->```", "<!--", ALLOW, "```"],
  };
  for (const [name, lines] of Object.entries(hidden)) assert.equal(allows(...lines), false, name);
});

test("#1933 attack: WHEN a comment or code GitHub closes or shows comes first THEN Allows: secret FOO counts", () => {
  const shown = {
    "a whole comment with four dashes": ["<!---->", ALLOW],
    "text after the empty comment": ["<!--> tail", ALLOW],
    "text after the other empty comment": ["<!---> tail", ALLOW],
    "an empty comment inline": ["x <!--> y", ALLOW],
    "both empty forms in a row": ["<!-->", "<!--->", ALLOW],
    "a real comment the empty comment's --> closes": ["<!--", "<!-->", ALLOW],
    "a code span's <!--, then an empty comment": ["`<!--`", "<!-->", ALLOW],
    "an empty comment in a code span": ["`<!-->`", ALLOW],
    "an empty comment, then a code span closed on its line": ["<!--> `x`", ALLOW],
    "an empty comment, then text the scan can't vouch for": ["<!-->", ALLOW, "[x]"],
    "a look-alike with a space that opens nothing": ["<! -->", ALLOW],
  };
  for (const [name, lines] of Object.entries(shown)) assert.equal(allows(...lines), true, name);
});

test("#1933 attack: WHEN a fence GitHub keeps open follows an empty comment THEN Allows: secret FOO hides", () => {
  const closer = (after, empty = "<!-->", run = "```") => [empty, run, run + after, ALLOW, run];
  const opener = (after, empty = "<!-->") => [empty, "```" + after, ALLOW, "```"];
  const hidden = {
    "a closer and a no-break space": closer("\u{a0}"),
    "a closer and a form feed": closer("\f"),
    "a closer and an ideographic space": closer("\u{3000}"),
    "a closer and a vertical tab": closer("\v"),
    "a closer and a BOM, after the other empty comment": closer("\u{feff}", "<!--->"),
    "a closer and a form feed, after the other empty comment": closer("\f", "<!--->"),
    "a tilde closer and a no-break space": closer("\u{a0}", "<!-->", "~~~"),
    "a tilde closer and an ideographic space": closer("\u{3000}", "<!-->", "~~~"),
    "an inline empty comment, then a closer and a no-break space": ["x <!--> y", "", "```", "```\u{a0}", ALLOW, "```"],
    "an opener with U+2028": opener("\u{2028}"),
    "an opener with U+2029, after the other empty comment": opener("\u{2029}", "<!--->"),
    "an inline empty comment, then an opener with U+2028": ["x <!--> y", "", "```\u{2028}", ALLOW, "```"],
  };
  for (const [name, lines] of Object.entries(hidden)) assert.equal(allows(...lines), false, name);
});

// An empty comment that starts its line opens an HTML block that ends on that line, so the rest of the line is raw HTML:
// a code span there is no code span, and a `<` in it may open a tag or a comment that hides every later line.
const span = (text) => `\`${text}\``;

test("#1933 attack: WHEN an empty comment opens a line and a `<` follows it there THEN Allows: secret FOO hides", () => {
  const hidden = {
    "a code span holding an opener": [`<!--> ${span("<!--")}`, ALLOW],
    "the other empty comment, then a code span holding an opener": [`<!---> ${span("<!--")}`, ALLOW],
    "a closer in a code span, then an opener in one": [`<!--> ${span("-->")} ${span("<!--")}`, ALLOW],
    "a double-backtick code span holding an opener": ["<!--> ``<!--``", ALLOW],
    "after a paragraph line": ["Some text", `<!--> ${span("<!--")}`, "", ALLOW],
    "the Allows line far below": [`<!--> ${span("<!--")}`, "", "More text.", "", ALLOW],
    "CRLF line endings": [`<!--> ${span("<!--")}\r\n${ALLOW}`],
    "a tag opening a single-quoted attribute": [`<!--> ${span("<a title='")}`, ALLOW, "it's"],
    "a script element": [`<!--> ${span("<script>")}`, ALLOW],
    "a style element": [`<!--> ${span("<style>")}`, ALLOW],
    "a textarea element": [`<!--> ${span("<textarea>")}`, ALLOW],
    "a processing instruction": [`<!--> ${span("<?")}`, ALLOW],
    "a backslash before the opener": [`<!--> ${span("\\<!--")}`, ALLOW],
    "U+2028 before the opener": [`<!--> ${span("\u{2028}<!--")}`, ALLOW],
  };
  for (const [name, lines] of Object.entries(hidden)) assert.equal(allows(...lines), false, name);
});

// The rule counts no columns, so four spaces and a lone tab (indented code on GitHub) hide too: the safe side.
test("#1933 attack: WHEN an empty comment follows only a container prefix and a `<` follows it THEN Allows: secret FOO hides", () => {
  const prefixes = {
    "one space": " ",
    "three spaces": "   ",
    "four spaces": "    ",
    "a tab": "\t",
    "a dash list item": "- ",
    "a plus list item": "+ ",
    "a star list item": "* ",
    "an ordered list item with a dot": "1. ",
    "an ordered list item with a parenthesis": "1) ",
    "a nine-digit ordered list item": "123456789. ",
    "a list item and a tab": "-\t",
    "an indented list item": "   - ",
    "an ordered list item in a list item": "- 1. ",
    "a block quote": "> ",
    "a block quote with no space": ">",
    "a list item in a block quote": "> - ",
  };
  for (const [name, prefix] of Object.entries(prefixes)) {
    for (const empty of ["<!-->", "<!--->"]) assert.equal(allows(`${prefix}${empty} ${span("<!--")}`, ALLOW), false, `${name}, ${empty}`);
  }
});

test("#1933: WHEN the empty comment is inline, or no `<` follows it on its line THEN Allows: secret FOO counts", () => {
  const shown = {
    "an inline empty comment, then a code span holding an opener": [`x <!--> ${span("<!--")}`, ALLOW],
    "a list item's empty comment, then a code span with no <": [`- <!--> ${span("x")}`, "", ALLOW],
    "an empty comment, then a code span holding a named reference": [`<!--> ${span("&lt;!--")}`, ALLOW],
    "an empty comment, then a code span holding a decimal reference": [`<!--> ${span("&#60;!--")}`, ALLOW],
    "an empty comment, then a code span holding a hex reference": [`<!--> ${span("&#x3c;!--")}`, ALLOW],
    "an empty comment, then a code span holding a fullwidth less-than sign": [`<!--> ${span("\u{ff1c}!--")}`, ALLOW],
  };
  for (const [name, lines] of Object.entries(shown)) assert.equal(allows(...lines), true, name);
});
