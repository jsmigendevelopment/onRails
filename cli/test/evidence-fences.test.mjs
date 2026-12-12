// #1937: claims() opens and closes fences, and skips indented code, the way GitHub renders a pull request body
// (CommonMark 0.31). A claim GitHub shows as text is never hidden. A claim GitHub shows as code doesn't count, except
// past a line claims() can't place (an HTML-like line, a fence a list item may hold), where it fails closed and counts.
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

// Review 7653683429 on PR #1976: inside an HTML block CommonMark opens no fence and no indented code (0.31, 4.6), so
// GitHub shows these claims as text, and main counted them.
test("#1937 HTML blocks: WHEN a claim sits in an HTML block THEN claims() returns it, as main did", () => {
  const review = [
    "<div>\n```\n```js\nChecks:\n- npm test",
    "<details>\n```\n``` js\nChecks:\n- npm test\n</details>",
    "<div>\n``` `x`\n```\nChecks:\n- npm test",
    "<textarea>\n\n    Checks:\n    - npm test\n</textarea>",
    "<script>\n\n    Checks:\n    - npm test\n</script>",
  ];
  for (const body of review) assert.deepEqual(claims(body), ["npm test"], JSON.stringify(body));
  const indented = LIST.map((line) => `    ${line}`);
  const shown = {
    "type 1, <pre> past a blank line": ["<pre>", "", "```", "```js", ...LIST, "</pre>"],
    "type 1, <style> with indented lines": ["<style>", "", ...indented, "</style>"],
    "type 2, a comment is gone before lines are read": ["<!--", "```js", "-->", ...LIST],
    "type 3, <? to ?>": ["<?php", "", ...indented, "?>"],
    "type 4, <! and a letter to >": ["<!X", "", ...indented, ">"],
    "type 5, <![CDATA[ to ]]>": ["<![CDATA[", "", ...indented, "]]>"],
    "type 6 interrupts a paragraph": ["Intro", "<div class=\"x\">", "```", "```js", ...LIST],
    "type 7, a lone complete tag": ["<span>", "```", "```js", ...LIST],
    "type 7, a closing tag": ["</custom-tag>", "```", "``` js", ...LIST],
  };
  for (const [name, lines] of Object.entries(shown)) assert.equal(claimed(...lines), true, name);
});

// Cap round (reviews 7654575194 and 7654746962): two rounds of exact HTML rules still met shapes GitHub reads another
// way. Past the first line that may start an HTML block, claims() now treats nothing as code, so these claims, which
// GitHub shows as code, count too: an extra record asked for, never a hidden claim.
test("#1937 fail-closed past HTML: WHEN a line may start an HTML block THEN no later claim is hidden, even one GitHub shows as code", () => {
  const indented = LIST.map((line) => `    ${line}`);
  const counted = {
    "type 1 ends at its end tag": ["<pre>", "</pre>", "```", "```js", ...LIST],
    "type 1 ends on its own line": ["<pre>x</pre>", "```", "```js", ...LIST],
    "type 6 ends at a blank line": ["<div>", "", "```", "```js", ...LIST],
    "type 6 ends at a blank line, then indented code": ["<div>", "", ...indented],
    "type 7 ends at a blank line": ["<span>", "", ...indented],
    "type 7 can't interrupt a paragraph": ["Intro", "<span>", "```js", ...LIST],
    "a whole-line comment": ["<!-- c -->", "", "```", ...LIST, "```"],
  };
  for (const [name, lines] of Object.entries(counted)) assert.equal(claimed(...lines), true, name);
  assert.equal(claimed("```", "<div>", ...LIST, "```"), false, "a tag inside a fence is code, not an HTML start");
  assert.equal(claimed("Intro", "", "    <div>", ...indented), false, "a tag in indented code is code, not an HTML start");
});

// Every input of the round 2 reviews: each is [] at 9b8694b3 and counts on main 6939589c. Pandoc shows the code review's
// lists, and the security review's list item ones, as text. It shows the form feed and table ones as code, where the
// security review reads cmark-gfm as opening an HTML block: counting them is right either way.
test("#1937 cap round: WHEN a round 2 review input is read THEN claims() returns its claim, as main does", () => {
  const review = [
    "**Note**\n<span>\n```\n\n```\nChecks:\n- npm test",
    "a | b\n<span>\n```\n\n```\nChecks:\n- npm test",
    "<a =x>\n```\n\n```\nChecks:\n- npm test",
    "Intro\n<search>\n```\n\n```\nChecks:\n- npm test",
    "<!x\n```\n>\n```\nChecks:\n- npm test",
    "- item\n\n  <div>\n```\n\n```\nChecks:\n- npm test",
    "<div>\n<!-- c -->\n```\n```js\nChecks:\n- npm test",
    "<div>\n<!-- c -->\n    Checks:\n    - npm test",
  ];
  for (const body of review) assert.deepEqual(claims(body), ["npm test"], JSON.stringify(body));
  const security = [
    "<div\f>\n```\n```js\nChecks:\n- npm run probe",
    "<pre\f>\n\n    Checks:\n    - npm run probe\n</pre>",
    "<div\v>\n```\n```js\nChecks:\n- npm run probe",
    "<pre\f>\n```\n```js\nChecks:\n- npm run probe",
    "<span\f>\n```\n```js\nChecks:\n- npm run probe",
    "</x\f>\n```\n```js\nChecks:\n- npm run probe",
    "<a\fhref=\"y\">\n```\n```js\nChecks:\n- npm run probe",
    "| a |\n| - |\nb\n<span>\n```\n```js\nChecks:\n- npm run probe",
    "| a |\n| - |\nb\n<span>\n\n    Checks:\n    - npm run probe",
    "- <div>\n  ```\n  ```js\n  Checks:\n  - npm run probe",
    "- item\n\n    <div>\n  ```\n  ```js\n  Checks:\n  - npm run probe",
  ];
  for (const body of security) assert.deepEqual(claims(body), ["npm run probe"], JSON.stringify(body));
});

// Found in this round's self-attack pass: each counts on main, and GitHub (pandoc 3.1.3 -f gfm) shows the list.
test("#1937 cap round: WHEN main counts a claim that GitHub shows as text THEN claims() returns it (self-attack inputs)", () => {
  const shown = {
    "a fence in a list item ends with the item": "- a\n  ```\nx\n```a`b\nChecks:\n- npm test",
    "a comment over a line ending hides a fence line": "foo <!--\n```\n-->\n```\n```a`b\nChecks:\n- npm test",
    "a backtick in a comment unmakes a fence": "```<!--`-->\nx\n```a`b\nChecks:\n- npm test",
    "below an indented Checks: line": "Intro\n\n    Checks:\n    - `npm run x`\n- npm test",
    "a fence right after a byte order mark": "\u{FEFF}```\nx\n```\nfoo\n```a`b\nChecks:\n- npm test",
  };
  for (const [name, body] of Object.entries(shown)) assert.equal(claims(body).includes("npm test"), true, name);
});

// Out of this round's fence, but the fail-closed rule covers them: main hides each claim too, and pandoc shows it.
test("#1937 cap round: WHEN a #1975 or #1982 shape is read THEN claims() returns the claim GitHub shows", () => {
  const shown = {
    "#1975, a fence in a list item ends with the item": "- a\n  ```\nb\n\nChecks:\n- npm test\n```",
    "#1975, ended by a line under the item's indent": "- a\n  ```\n  x\nChecks:\n- npm test\n```",
    "#1982, a whole-line comment in a type 6 block": "<div>\n<!-- c -->\n```\nChecks:\n- npm test",
  };
  for (const [name, body] of Object.entries(shown)) assert.equal(claims(body).includes("npm test"), true, name);
});

// Security review 7656350093 on PR #1976: a comment between a lone CR and an LF leaves one line end (CRLF) in the text
// claims() reads, and two in what codeLines() reads, so each later claim was judged by an earlier line's code status.
// Pandoc 3.1.3 (-f gfm) shows each claim below as a list item. Main counts each, but the one after a byte order mark.
test("#1976 line ends: WHEN a comment sits between a lone CR and an LF THEN claims() returns every claim GitHub shows", () => {
  const review = {
    "```\na\r<!--c-->\nb\r<!--c-->\n```\nChecks:\n- npm test": ["npm test"],
    "```\na\r<!--c-->\nb\r<!--c-->\nc\r<!--c-->\n```\nx\nChecks:\n- npm test\n- npm run lint": ["npm test", "npm run lint"],
  };
  for (const [body, want] of Object.entries(review)) assert.deepEqual(claims(body), want, JSON.stringify(body));
  const shown = {
    "once, then an indented Checks: line": "```\na\r<!--c-->\n```\n\n    Checks:\n- npm test",
    "a tilde fence": "~~~\na\r<!--c-->\nb\r<!--c-->\n~~~\nChecks:\n- npm test",
    "two comments side by side": "```\na\r<!--a--><!--b-->\n```\n\n    Checks:\n- npm test",
    "CR, CR, comment, LF": "```\na\r\r<!--c-->\n```\n\n    Checks:\n- npm test",
    "on the opener's line": "```\r<!--c-->\na\r<!--c-->\n```\nChecks:\n- npm test",
    "after a byte order mark": "\u{FEFF}```\na\r<!--c-->\nb\r<!--c-->\n```\nChecks:\n- npm test",
  };
  for (const [name, body] of Object.entries(shown)) assert.equal(claims(body).includes("npm test"), true, name);
});

// The differential's generator can't take this shape without a new digest and CONFIRMED list, so a fixed sweep stands
// in: each fence kind, one to three joined line ends, three comment forms and three tails. Pandoc shows every claim.
test("#1976 line ends: WHEN a fence holds one to three comments between a lone CR and an LF THEN no claim after it is hidden", () => {
  const fences = [["```", "```"], ["~~~", "~~~"], ["````", "````"], ["```js", "```"]];
  const comments = ["<!--c-->", "<!-- c -->", "<!--a--><!--b-->"];
  const tails = ["Checks:\n- npm test", "\n    Checks:\n- npm test", "x\nChecks:\n- npm run lint\n- npm test"];
  for (const [opener, closer] of fences) {
    for (const comment of comments) {
      for (let joins = 1; joins <= 3; joins++) {
        const inside = Array.from({ length: joins }, (_, i) => `l${i}\r${comment}\n`).join("");
        for (const tail of tails) {
          const body = `${opener}\n${inside}${closer}\n${tail}`;
          assert.equal(claims(body).includes("npm test"), true, JSON.stringify(body));
        }
      }
    }
  }
});

// Self-attack, same round: a JavaScript `.` stops at U+2028 and U+2029, where GitHub reads on to the line end, so
// codeLines() missed an opener holding one and took its closer for an opener. A line holding one now fails closed.
test("#1976 line ends: WHEN a fence opener's info holds U+2028 or U+2029 THEN claims() returns the claim after its closer", () => {
  const shown = {
    "U+2028 after the backticks": "```\u{2028}\na\n```\nChecks:\n- npm test",
    "U+2029 after the backticks": "```\u{2029}\na\n```\nChecks:\n- npm test",
    "U+2028 in a tilde opener's info": "~~~ x\u{2028}y\na\n~~~\nChecks:\n- npm test",
    "then an indented Checks: line": "```\u{2028}\na\n```\n\n    Checks:\n- npm test",
  };
  for (const [name, body] of Object.entries(shown)) assert.equal(claims(body).includes("npm test"), true, name);
});
