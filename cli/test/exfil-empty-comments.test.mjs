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
    "an escaped empty comment": ["\\<!-->", ALLOW],
    "a look-alike with a space that opens nothing": ["<! -->", ALLOW],
  };
  for (const [name, lines] of Object.entries(shown)) assert.equal(allows(...lines), true, name);
});
