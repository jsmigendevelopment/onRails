// #1151 self-attack: ways a source title could pass in prose or a broken note could pass, the time each input shape
// takes, and the scripts' own text. Every case here failed or was missing before its fix.
import { after, test as nodeTest } from "node:test";
import { setImmediate } from "node:timers/promises";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkText, sourceList } from "../../.agents/skills/writing-for-people/scripts/check-notes.mjs";
import { cpuMicros } from "./scan-growth.mjs";
import { invisible } from "../../.agents/skills/writing-for-people/scripts/prose-rules.mjs";

const expectedCases = [];
function test(name, run) {
  // Registration sees every case even when Node filters execution.
  expectedCases.push(name);
  nodeTest(name, run);
}
if (process.env.ONRAILS_NOTES_CASES === "1") {
  after((t) => t.diagnostic(`expected notes cases ${JSON.stringify(expectedCases)}`));
}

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
    "one link per list item": rep(`- [a](https://e.org/x) ${"a".repeat(56)}\n`),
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
// CPU time excludes scheduler pauses. Keep wall time for the separate elapsed-time ceiling.
const cpuNow = () => cpuMicros(process.threadCpuUsage ?? process.cpuUsage);
async function time(text, reps) {
  let wall = 0, cpu = 0;
  for (let i = 0; i < reps; i++) {
    // Let V8 do incremental GC between checks instead of forcing it into the next check.
    await setImmediate();
    const wallStart = performance.now(), cpuStart = cpuNow();
    checkText("x.md", text, { footnotes: true, sources: ["https://e.org/x"] });
    cpu += cpuNow() - cpuStart;
    wall += performance.now() - wallStart;
  }
  return { cpu: cpu / (1_000 * reps), wall: wall / reps };
}

async function measureGrowth(name, limit) {
  // Warm the small input before calibration. Each leg checks the same total bytes,
  // so both sizes generate a comparable amount of garbage per sample.
  const one = Math.min((await time(small[name], 1)).cpu, (await time(small[name], 1)).cpu, (await time(small[name], 1)).cpu);
  const largeReps = Math.max(1, Math.ceil(150 / (4 * one)));
  const smallReps = 4 * largeReps;
  const smallSample = () => time(small[name], smallReps);
  const largeSample = () => time(large[name], largeReps);
  const ratios = [];
  let ratio = Infinity, fastestLarge = Infinity;
  for (let i = 0; i < 9; i++) {
    const [base, grown] = i % 2 ? [await largeSample(), await smallSample()].reverse() : [await smallSample(), await largeSample()];
    ratios.push(grown.cpu / base.cpu);
    fastestLarge = Math.min(fastestLarge, grown.wall);
    if (i < 2 || i % 2) continue;
    ratio = ratios.toSorted((a, b) => a - b)[i / 2];
    if (ratio <= limit || fastestLarge >= 10_000) break;
  }
  const detail = `median 1.6 MB / 400 KB CPU ratio ${ratio.toFixed(2)}× (${ratios.length} pairs, ${smallReps} small and ${largeReps} large checks per pair, pair ratios ${ratios.map((r) => r.toFixed(2)).join(", ")})`;
  return { ratio, fastestLarge, detail };
}

for (const name of Object.keys(small)) {
  test(`AC-1151-1 timing: WHEN the input is ${name} THEN 1.6 MB takes at most 8 times as long as 400 KB, and under 10 seconds`, async (t) => {
    // A 4× increase is about 4× the work on a linear path and 16× on a quadratic path.
    const { ratio, fastestLarge, detail } = await measureGrowth(name, 8);
    t.diagnostic(`growth: ${detail}; unrounded ratio ${ratio}`);
    assert.ok(ratio <= 8, detail);
    assert.ok(fastestLarge < 10_000, `1.6 MB ${Math.round(fastestLarge)} ms`);
  });
}

test("AC-1162-3: shortcut links scale by at most 4.5 times", async (t) => {
  // Fix the initial young-generation size so the tight limit measures the same heap at both sizes.
  const heap = ["--min-semi-space-size=32", "--max-semi-space-size=32"];
  if (!heap.every((arg) => process.execArgv.includes(arg))) {
    const { runNotesTiming } = await import("./notes-timing-run.mjs");
    const root = fileURLToPath(new URL("../..", import.meta.url));
    const { code, output } = await runNotesTiming(root, ...heap, "--test-name-pattern=^AC-1162-3");
    assert.equal(code, 0, output);
    const detail = /^# (median 1.6 MB .+)$/m.exec(output)?.[1];
    assert.ok(detail, output);
    t.diagnostic(detail);
    return;
  }
  const name = "many shortcut links";
  // Prime the heap with the large result before measuring steady-state growth.
  await time(large[name], 4);
  const { ratio, detail } = await measureGrowth(name, 4.5);
  assert.ok(ratio <= 4.5, detail);
  t.diagnostic(detail);
});

test("#1151 pitfall: WHEN the notes scripts and tests are read THEN they hold no hidden character", () => {
  const scripts = ["check-notes", "notes-markdown", "notes-links"].map((n) => `../../.agents/skills/writing-for-people/scripts/${n}.mjs`);
  for (const path of [...scripts, "./check-notes.test.mjs", "./check-notes-attack.test.mjs"]) {
    const text = readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
    assert.deepEqual(invisible(path, text, "block"), [], path);
  }
});
