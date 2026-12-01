// #1151 self-attack: ways a source title could pass in prose or a broken note could pass, the time each input shape
// takes, and the scripts' own text. Every case here failed or was missing before its fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkText, sourceList } from "../../.agents/skills/writing-for-people/scripts/check-notes.mjs";
import { invisible } from "../../.agents/skills/writing-for-people/scripts/prose-rules.mjs";

const strays = (text, options = {}) => checkText("post.md", text, { footnotes: true, ...options }).filter((f) => f.rule === "source-in-prose");
const NOTE = "\n\n[^a]: [Rainfall](https://weather.example.org/rainfall)\n";
const URL_ = "https://weather.example.org/rainfall";

const attacks = {
  "a reference-style link": `See it.[^a] [Rainfall][r]\n\n[r]: ${URL_}${NOTE}`,
  "a reference whose destination is on the next line": `See it.[^a] [Rainfall][r]\n\n[r]:\n  <${URL_}>${NOTE}`,
  "a collapsed reference link": `See it.[^a] [Rainfall][]\n\n[RAINFALL]: ${URL_}${NOTE}`,
  "a shortcut link before an undefined label": `See it.[^a] [Rainfall][nothing]\n\n[rainfall]: ${URL_}${NOTE}`,
  "an autolink": `See it.[^a] <${URL_}>${NOTE}`,
  "a bare www. URL": `See it.[^a] www.weather.example.org/rainfall.${NOTE}`,
  "other case and a trailing slash": `See it.[^a] [Rainfall](HTTPS://Weather.Example.ORG/rainfall/)${NOTE}`,
  "an entity in the destination": `See it.[^a] [Rainfall](https://weather.example.org/r&#97;infall)${NOTE}`,
  "a %-escaped letter": `See it.[^a] [Rainfall](https://weather.example.org/%72ainfall)${NOTE}`,
  "a protocol-relative URL with utm_ parameters": `See it.[^a] [Rainfall](//weather.example.org/rainfall?utm_source=post&utm_medium=x)${NOTE}`,
  "a default port, a trailing dot and index.html": `See it.[^a] [Rainfall](https://weather.example.org.:443/rainfall/index.html)${NOTE}`,
  "a raw <a> with an unquoted href": `See it.[^a] <A HREF=${URL_}>Rainfall</A>${NOTE}`,
  "an unclosed raw <a>": `See it.[^a] <a href='${URL_}'>Rainfall${NOTE}`,
  "a raw <a> inside <code>": `See it.[^a] <code><a href="${URL_}">Rainfall</a></code>${NOTE}`,
  "a raw <a> inside <pre>": `See it.[^a]\n\n<pre><a href="${URL_}">Rainfall</a></pre>${NOTE}`,
  "a link inside image alt text": `See it.[^a]\n\n![Chart [Rainfall](${URL_})](c.png)${NOTE}`,
  "a URL in a raw image's alt": `See it.[^a]\n\n<img src="c.png" alt="Data from ${URL_}">${NOTE}`,
  "a link split over two lines": `See it.[^a] [Rain\nfall](${URL_})${NOTE}`,
  "a link with a title and angle brackets": `See it.[^a] [Rainfall](<${URL_}> "Rain")${NOTE}`,
  "a link after a code span holding <!--": `See it.[^a] \`<!--\` then [Rainfall](${URL_})\n\nLater -->.${NOTE}`,
  "a link after a fence holding <!--": `See it.[^a]\n\n\`\`\`html\n<!-- start\n\`\`\`\n\n[Rainfall](${URL_})\n\n-->${NOTE}`,
  "a line that only looks like a definition": `See it.[^a]\n\n[Aside]: read [Rainfall](${URL_}) first.${NOTE}`,
  "a source given only in the source list": "See it. [Survey](https://soil.example.org/survey)\n",
};
for (const [name, text] of Object.entries(attacks)) {
  test(`AC-1151-1 self-attack: WHEN a source-only link is written as ${name} THEN it is still found`, () => {
    const found = strays(text, { sources: ["https://soil.example.org/survey"] });
    assert.ok(found.length >= 1, JSON.stringify(checkText("post.md", text, { footnotes: true })));
  });
}

const broken = {
  "a note inside a code fence": ["A.[^a]\n\n```\n[^a]: [R](https://e.org/r)\n```\n", "broken-ref"],
  "a note inside an HTML comment": ["A.[^a]\n\n<!--\n[^a]: [R](https://e.org/r)\n-->\n", "broken-ref"],
  "a note in indented code": ["A.[^a]\n\n    [^a]: [R](https://e.org/r)\n", "broken-ref"],
  "a note inside front matter": ["---\nx: 1\n[^a]: [R](https://e.org/r)\n---\nA.[^a]\n", "broken-ref"],
  "a source only inside a code span": ["A.[^a]\n\n[^a]: `https://e.org/r`\n", "note-no-source"],
  "a source only inside a comment": ["A.[^a]\n\n[^a]: Rain. <!-- https://e.org/r -->\n", "note-no-source"],
  "a source only as a back link": ["A.[^a]\n\n[^a]: Rain. [back](#ref-a)\n", "note-no-source"],
  "the same ID with sources differing only in the #part": ["A.[^a]\n\n[^a]: [R](https://e.org/r#one)\n\n[^a]: [R](https://e.org/r#two)\n", "note-two-sources"],
  "the same ID in different case": ["A.[^A]\n\n[^a]: [R](https://e.org/one)\n\n[^A]: [R](https://e.org/two)\n", "note-two-sources"],
  "a note that cites only itself": ["[^a]: [R](https://e.org/r), see [^a].\n", "unused-note"],
};
for (const [name, [text, id]] of Object.entries(broken)) {
  test(`AC-1151-3 to 6 self-attack: WHEN the input has ${name} THEN ${id} is reported`, () => {
    assert.ok(checkText("post.md", text).some((f) => f.rule === id), JSON.stringify(checkText("post.md", text)));
  });
}

test("AC-1151-7 self-attack: WHEN a marker sits in a code span, is escaped, or a URL sits in front matter THEN nothing is reported", () => {
  const page = `---\ncanonical: ${URL_}\n---\nUse \`[^x]\` or \\[^y] to add a note. [Try it](https://app.example.com/try).[^a]${NOTE}`;
  assert.deepEqual(checkText("post.md", page, { footnotes: true }), []);
});

test("AC-1151-1 self-attack: WHEN the source list has a byte order mark, Windows line ends and trailing comments THEN each URL is read", () => {
  assert.deepEqual(sourceList("\uFEFFhttps://a.example.org/x  # first\r\n# a comment\r\n\r\nhttps://b.example.org/y\r\n"), ["https://a.example.org/x", "https://b.example.org/y"]);
});

// Each input shape at a given size. A shape that grows by repeating a piece repeats it to about `size` characters.
function shapes(size) {
  const rep = (s) => s.repeat(Math.ceil(size / s.length));
  return {
    "a paragraph full of source links": `See it.[^a] ${rep("[a](https://e.org/x) ")}\n\n[^a]: [x](https://e.org/x)\n`,
    "one note ID repeated": rep("[^a]: [x](https://e.org/x)\n\n"),
    "a list followed by link lines": "- a\n".repeat(Math.ceil((size * 0.8) / 4)) + "[t](https://e.org/x)\n".repeat(Math.ceil((size * 0.2) / 21)),
    "a table row of link cells": `| a | b |\n|---|---|\n| ${rep("[a](https://e.org/x) | ")}\n`,
    "many references": rep("Claim.[^a] ") + "\n\n[^a]: [x](https://e.org/x)\n",
    "many open brackets": rep("["),
    "many bracket-paren pairs": rep("]("),
    "many backtick runs": rep("`` ` "),
    "a note with many continuation lines": "[^a]: x\n" + rep("    more [x](https://e.org/x)\n"),
    "many unclosed anchors": rep('<a href="https://e.org/x">'),
    "many unclosed comments on one line": rep("<!--") + "\n-->\n",
    "many shortcut links": rep("[l] ") + "\n\n[l]: https://e.org/x\n",
    "many bare URLs": rep("www.e.org/x "),
  };
}
const small = shapes(400_000), large = shapes(1_600_000);
// The time of one check, as the mean of `reps` checks in a row.
const time = (text, reps) => {
  const started = performance.now();
  for (let i = 0; i < reps; i++) checkText("x.md", text, { footnotes: true, sources: ["https://e.org/x"] });
  return (performance.now() - started) / reps;
};
for (const name of Object.keys(small)) {
  test(`AC-1151-1 timing: WHEN the input is ${name} THEN 1.6 MB takes at most 8 times as long as 400 KB, and under 10 seconds`, () => {
    // Four times the input: a linear path takes about 4 times as long, a quadratic one about 16. The limit of 8 sits
    // between, far from both, so load and a one-off spike at one size don't decide it. On a loaded machine the
    // scheduler pauses a run that lasts longer than its time slice, so each sample repeats the check until the 400 KB
    // one lasts about 150 ms, and both sizes span many slices and are paused alike. The best of at least three samples
    // of each, taken in turn, and up to nine while the ratio is over; a quadratic path stays near 16 however many it
    // gets.
    // The first check also compiles the code, so the fastest of three sets the count.
    const one = Math.min(time(small[name], 1), time(small[name], 1), time(small[name], 1));
    const reps = Math.max(1, Math.ceil(150 / one));
    let base = Infinity, grown = Infinity;
    for (let i = 0; i < 9 && (i < 3 || (grown / base > 8 && grown < 10_000)); i++) {
      base = Math.min(base, time(small[name], reps));
      grown = Math.min(grown, time(large[name], reps));
    }
    assert.ok(grown / base <= 8, `400 KB ${base.toFixed(1)} ms, 1.6 MB ${grown.toFixed(1)} ms, ${reps} a sample`);
    assert.ok(grown < 10_000, `1.6 MB ${Math.round(grown)} ms`);
  });
}


test("#1151 pitfall: WHEN the notes scripts and tests are read THEN they hold no hidden character", () => {
  const scripts = ["check-notes", "notes-markdown", "notes-links"].map((n) => `../../.agents/skills/writing-for-people/scripts/${n}.mjs`);
  for (const path of [...scripts, "./check-notes.test.mjs", "./check-notes-attack.test.mjs"]) {
    const text = readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
    assert.deepEqual(invisible(path, text, "block"), [], path);
  }
});
