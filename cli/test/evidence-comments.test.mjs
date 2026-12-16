// #1928: a `<!--` that GitHub shows as code doesn't hide a pull request body's later `Checks:` claims, and every `<!--`
// it may read as a real comment still does. Its own file: evidence.test.mjs is past the 500-line stop.
import assert from "node:assert/strict";
import { test } from "node:test";
import { claims } from "../../.agents/skills/coordinate/scripts/evidence.mjs";

const CLAIM = "node --test cli/test/evidence.test.mjs";
const LIST = ["Checks:", `- \`${CLAIM}\``];
const claimed = (...lines) => claims(lines.join("\n")).includes(CLAIM);

test("AC-1928-1: WHEN a PR body quotes `<!--` in a code span and lists a claim on a later line THEN claims() returns that claim", () => {
  assert.equal(claimed("Fixes how `<!--` in a code span hides later lines.", "", ...LIST), true);
  assert.equal(claimed("- `AC-1` (auto): WHEN the body has `<!--` THEN it hides", "", ...LIST), true);
  assert.equal(claimed("``<!--``, `` ` <!-- ``, `-->` and `<!--` again", "", ...LIST), true);
  assert.equal(claimed("`<!--`\r", "\r", "Checks:\r", `- \`${CLAIM}\`\r`, ""), true, "CRLF line endings");
  assert.equal(claimed("Run this:", "```html", "<!-- a note", "```", "", ...LIST), true, "a closed fenced code block");
  assert.equal(claimed("~~~ `info`", "<!--", "~~~~", "", ...LIST), true, "a closed tilde fence");
});

test("AC-1928-2: WHEN a real unclosed `<!--` outside code precedes a claim THEN claims() doesn't return it", () => {
  assert.equal(claimed("<!--", ...LIST), false);
  assert.equal(claimed("Some text <!-- a note", "", ...LIST), false);
  assert.equal(claimed("```", "x", "```", "<!--", ...LIST), false, "after the fence closes");
  assert.equal(claimed("`<!--` and then <!--", "", ...LIST), false, "after a code span on the same line");
  assert.equal(claimed("`<!--`", "<!--", ...LIST), false, "after a code span on an earlier line");
  assert.equal(claimed("<!--", ...LIST, "-->"), false, "a closed comment holding the list");
  assert.equal(claimed("`x` <!--", ...LIST, "-->"), false, "a closed comment after a code span");
});

test("#1928 threat list: WHEN a backtick before `<!--` may not be a code span on GitHub THEN the claim stays hidden", () => {
  const hidden = {
    "an unmatched backtick": ["` <!--", ...LIST],
    "an escaped backtick": ["\\`<!--`", ...LIST, "-->"],
    "a code span that may span two lines": ["` a", "b ` <!-- `", ...LIST, "-->"],
    "a tag that may hold the backtick": ["<a title='`'><!--`", ...LIST, "-->"],
    "a link destination": ["[a](/u`) <!-- `", ...LIST, "-->"],
    "a www autolink": ["www.example.com/` <!-- `", ...LIST, "-->"],
    "an https autolink, then a vertical tab": ["https://example.com/\v` <!-- `", ...LIST, "-->"],
    "GitHub math": ["$a`$ <!-- `", ...LIST, "-->"],
    "a lone carriage return as a line ending": ["`<!--`\r<!--\r" + LIST.join("\r"), "-->"],
    "an indented fence closed at the start of a line": ["  ```", "x", "```", "<!--", ...LIST, "-->"],
  };
  for (const [name, lines] of Object.entries(hidden)) assert.equal(claimed(...lines), false, name);
});
