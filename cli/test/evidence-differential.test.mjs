// #1937 cap round (PR #1976): claims() against main's (6939589c) on 3,000 seeded pull request bodies. claims() may
// return fewer claims than main only where GitHub shows the dropped claim as code. Each body where it does was checked
// once with pandoc 3.1.3 while building (-f gfm, no YAML front matter, a lone CR given as the line ending CommonMark
// reads), and pandoc put every line main read the claim from in a code block. Those bodies are CONFIRMED below, so this
// test never runs pandoc. A body outside the list that loses a claim fails. A change to the generator fails the digest:
// check the new bodies with pandoc again.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { claims } from "../../.agents/skills/coordinate/scripts/evidence.mjs";
import { hideComments } from "../../.agents/skills/coordinate/scripts/html-comments.mjs";

// main's claims() at 6939589c, before #1937.
function mainClaims(body) {
  const lines = hideComments(body, "").split(/\r?\n/);
  const found = [];
  let fence = null;
  let inList = false;
  for (const line of lines) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      inList = false;
    } else if (/^\s*(?:[-*]\s+)?(?:\*\*)?Checks:(?:\*\*)?\s*$/i.test(line)) inList = true;
    else if (inList && /^\s*[-*]\s+\S/.test(line)) {
      const item = line.replace(/^\s*[-*]\s+/, "");
      found.push(/^`([^`]+)`$/.exec(item)?.[1] ?? item);
    } else inList = false;
  }
  return [...new Set(found)];
}

// mulberry32: a small seeded generator, so every run builds the same bodies.
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Lines a body is built from. X becomes a claim token unique in its body (c<n>x).
const PLAIN = [
  "```", "```", "```", "```js", "``` js", "~~~", "~~~ x", "````", "```a`b", "``` `x`", "   ```", "  ```", "  ~~~", "    ```",
  "\t```", "```\f", "\f```", "``` \t", "```\v", "```\u{A0}", "\u{FEFF}```", "``` ~~~", "~~~ ```", "`````",
  "    code", "\tcode", "     code", "    Checks:", "    - `X`", "\t- X", " \t  x", "      - X",
  "- item X", "- X", "1. item", "10. item", "  - nested X", "* X", "+ X", "- ``` X", "-", "-\tX", "-     code", "-\t```",
  " - ```", "> q", "> ```", ">", "> - ```", "- > ```", "[^1]: note", "[a]: /u '", "'",
  "| a | b |", "| - | - |", "a | b", "# H", "#", "Intro", "Intro\f", "**Note**", "***", "---", "* * *",
  "", "", "", "", "  ", "\t", "\f", "\v",
];
const HTML = [
  "<div>", "</div>", "<span>", "<pre>", "</pre>", "<!x", ">", "<a =x>", "<div\f>", "<search>", "<?x", "?>", "<details>",
  "</custom-tag>", "<!-- c -->", "x <!-- c -->", "<!--", "-->", "a <!-- `b` -->", "```js <!-- c -->", "- <div> X",
  "[^1]: <div>", "    <div>",
];
const HEADS = ["Checks:", "**Checks:**", "  Checks:", "- Checks:", "    Checks:"];
const ITEMS = ["- `X`", "- X", "  - X", "* `X`", "    - X", "   - X"];
const ENDS = ["\n", "\n", "\n", "\n", "\n", "\n", "\n", "\r\n", "\r"];
const pick = (next, list) => list[Math.floor(next() * list.length)];

/** `count` bodies from `seed`: fences, indented code, HTML-like lines, lists, quotes, footnotes, tables, headings,
 * comments, form feeds, vertical tabs, tabs, and LF, CRLF or lone CR line endings, with `Checks:` lists among them. */
function bodies(seed, count) {
  const next = random(seed);
  const out = [];
  for (let b = 0; b < count; b++) {
    let n = 0;
    const token = (line) => line.replace("X", () => `c${n++}x`);
    const lines = [];
    for (let size = 2 + Math.floor(next() * 14); size > 0; size--) {
      const r = next();
      if (r < 0.25) {
        lines.push(pick(next, HEADS));
        for (let items = 1 + Math.floor(next() * 2); items > 0; items--) lines.push(token(pick(next, ITEMS)));
      } else lines.push(token(pick(next, r < 0.33 ? HTML : PLAIN)));
    }
    out.push(lines.reduce((text, line) => text + pick(next, ENDS) + line));
  }
  return out;
}

const SEED = 1937;
const COUNT = 3000;
const DIGEST = "757c6f14621588e7ed43930fefa4504549e6558cbda9bd3b06a6f981387a78c4";
// The bodies where claims() returned fewer claims than main, each dropped claim in a code block in pandoc's output.
const CONFIRMED = new Set([
  10, 50, 56, 76, 108, 153, 159, 184, 188, 191, 215, 236, 239, 259, 332, 340, 398, 415, 437, 454, 476, 481, 496, 505, 530,
  566, 582, 583, 592, 596, 609, 668, 705, 729, 745, 773, 794, 799, 815, 829, 858, 876, 878, 939, 950, 966, 971, 1001, 1013,
  1016, 1059, 1083, 1098, 1128, 1142, 1208, 1212, 1217, 1226, 1256, 1291, 1323, 1353, 1366, 1375, 1396, 1425, 1473, 1481,
  1546, 1606, 1675, 1686, 1695, 1714, 1741, 1748, 1778, 1807, 1818, 1844, 1854, 1862, 1887, 1923, 1925, 1934, 1947, 1973,
  1994, 2003, 2039, 2049, 2052, 2072, 2104, 2111, 2168, 2204, 2248, 2263, 2322, 2350, 2356, 2378, 2399, 2437, 2449, 2462,
  2516, 2527, 2572, 2574, 2593, 2597, 2616, 2639, 2641, 2696, 2726, 2733, 2740, 2743, 2788, 2803, 2804, 2859, 2875, 2895,
  2897, 2903, 2913, 2926, 2965, 2970, 2987,
]);

test("#1937 differential: WHEN claims() returns fewer claims than main on a seeded body THEN pandoc showed each dropped claim as code", () => {
  const list = bodies(SEED, COUNT);
  assert.equal(createHash("sha256").update(JSON.stringify(list)).digest("hex"), DIGEST, "the generator changed: check the bodies with pandoc again");
  const fewer = [];
  for (const [i, body] of list.entries()) {
    const head = claims(body);
    if (mainClaims(body).some((claim) => !head.includes(claim))) fewer.push(i);
  }
  assert.deepEqual(fewer.filter((i) => !CONFIRMED.has(i)), [], "bodies where claims() drops a claim main counts that pandoc didn't show as code");
  assert.ok(list.filter((body) => mainClaims(body).length).length > COUNT / 2, "most bodies hold a claim main counts");
});
