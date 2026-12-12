// #1937: claims() opens and closes fences, and skips indented code, the way GitHub renders a pull request body
// (CommonMark 0.31). A claim GitHub shows as code never counts, and a claim GitHub shows as text is never hidden.
// Its own file: evidence.test.mjs is past the 500-line stop.
import assert from "node:assert/strict";
import { test } from "node:test";
import { claims } from "../../.agents/skills/coordinate/scripts/evidence.mjs";

const CLAIM = "node --test cli/test/evidence.test.mjs";
const LIST = ["Checks:", `- \`${CLAIM}\``];
const claimed = (...lines) => claims(lines.join("\n")).includes(CLAIM);

test("AC-1937-1: WHEN a fence's closer line has text after the backticks and a claim follows inside the still-open block THEN claims() doesn't return it", () => {
  assert.equal(claimed("```", "x", "```js", ...LIST), false);
  assert.equal(claimed("```sh", "x", "``` js", "", ...LIST), false, "a space, then text");
  assert.equal(claimed("~~~", "x", "~~~ note", ...LIST), false, "a tilde fence");
  assert.equal(claimed("````", "x", "````` a", ...LIST), false, "a longer run, then text");
});

test("AC-1937-2: WHEN the real closer follows and a claim line comes after it THEN claims() returns it", () => {
  assert.equal(claimed("```", "x", "```js", "```", "", ...LIST), true);
  assert.equal(claimed("```", "``` js", "```  \t", ...LIST), true, "spaces and a tab after the closer");
  assert.equal(claimed("```", "```js", "   ````", ...LIST), true, "a longer closer, indented 3");
  assert.equal(claimed("~~~", "~~~ a", "~~~", ...LIST), true, "a tilde fence");
});

test("AC-1937-3: WHEN a `Checks:` list sits in a 4-space indented code block (after a blank line) THEN claims() doesn't return its lines", () => {
  const indented = LIST.map((line) => `    ${line}`);
  assert.equal(claimed("Intro", "", ...indented), false);
  assert.equal(claimed(...indented), false, "at the start of the body");
  assert.equal(claimed("Intro", "", ...LIST.map((line) => `\t${line}`)), false, "a tab indents to column 4");
  assert.equal(claimed("Intro", "", "    code", "", ...indented), false, "a blank line inside the code block");
  assert.equal(claimed("```", "x", "```", ...indented), false, "right after a closed fence");
});

test("AC-1937-4: WHEN a three-backtick line has a backtick in its info string and a claim follows THEN claims() returns the claim", () => {
  assert.equal(claimed("```a`b", "", ...LIST), true);
  assert.equal(claimed("``` `js`", "", ...LIST), true, "a code span after the backticks");
});

test("#1937 fail-closed: WHEN GitHub shows a claim as code THEN it stays hidden, and WHEN it shows it as text THEN it counts", () => {
  const hidden = {
    "a tilde fence's info may hold a backtick": ["~~~ `x`", ...LIST, "~~~"],
    "backticks don't close a tilde fence": ["~~~", "```", ...LIST],
    "tildes don't close a backtick fence": ["```", "~~~", ...LIST],
    "a shorter run doesn't close": ["````", "```", ...LIST],
    "a closer indented 4 doesn't close": ["```", "    ```", ...LIST],
    "an unclosed fence runs to the end": ["```", ...LIST],
    "a lone carriage return ends the opener's line": ["```js\rx", ...LIST, "```"],
  };
  for (const [name, lines] of Object.entries(hidden)) assert.equal(claimed(...lines), false, name);
  const shown = {
    "a list right after indented code ends": ["Intro", "", "    code", ...LIST],
    "an indented line continues a paragraph": ["Intro", "    more", "", ...LIST],
    "an indented list under a paragraph line": ["Checks:", `    - \`${CLAIM}\``],
    "indented lines inside a list item": ["- item", "", "    Checks:", `    - \`${CLAIM}\``],
    "indented lines inside a footnote": ["[^1]: note", "", "    Checks:", `    - \`${CLAIM}\``],
    "a fence indented 4 is code, not a fence": ["Intro", "", "    ```", ...LIST],
    "a lone carriage return ends the closer's line": ["```", "x", "```\r\r", ...LIST],
  };
  for (const [name, lines] of Object.entries(shown)) assert.equal(claimed(...lines), true, name);
});
