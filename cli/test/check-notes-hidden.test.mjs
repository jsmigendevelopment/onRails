// #1154, from the review of PR #1153: text a reader sees that the notes check or the prose check treated as hidden.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { checkText } from "../../.agents/skills/writing-for-people/scripts/check-notes.mjs";
import { checkFiles } from "../../.agents/skills/writing-for-people/scripts/check-prose.mjs";
import { checksFrom } from "../../.agents/skills/writing-for-people/scripts/prose-config.mjs";
import { paragraphEnds } from "../../.agents/skills/writing-for-people/scripts/prose-inline.mjs";
import { cpuMicros } from "./scan-growth.mjs";

const URL_ = "https://weather.example.org/rainfall";
const NOTE = `\n\n[^a]: [Rainfall](${URL_})\n`;
const strays = (text, file = "post.md") => checkText(file, text, { footnotes: true, sources: [URL_] }).filter((f) => f.rule === "source-in-prose");
const tickets = (text) => checkFiles(["x.md"], checksFrom({}), [{ use: "issue", avoid: ["ticket"] }], () => text).filter((f) => f.rule === "term");

test("AC-1154-1: WHEN a paragraph holds an unclosed <!-- mid-line THEN the paragraphs after it are still checked by check-notes", () => {
  assert.equal(strays(`Start <!-- oops\n\nSee [Rainfall](${URL_}).[^a]\n\nEnd. -->${NOTE}`).length, 1);
  assert.equal(strays(`Start <!-- oops\nsame paragraph, no end\n\nSee [Rainfall](${URL_}).[^a]\n\n<!-- later -->${NOTE}`).length, 1);
});

test("AC-1154-1: WHEN a paragraph holds an unclosed <!-- mid-line THEN the paragraphs after it are still checked by check-prose", () => {
  assert.equal(tickets("Start <!-- oops\n\nOpen a ticket here.\n\nEnd. -->\n").length, 1);
});

test("AC-1154-1: WHEN a comment starts a line or closes in its own paragraph THEN it still hides its text", () => {
  assert.equal(strays(`Start.\n<!--\n\nSee [Rainfall](${URL_}).\n\n-->\n\nEnd.${NOTE}`).length, 0);
  assert.equal(strays(`Start <!-- a\nb --> See [Rainfall](${URL_}).${NOTE}`).length, 1);
  assert.equal(tickets("Start.\n\n<!--\n\nOpen a ticket here.\n\n-->\n\nEnd.\n").length, 0);
  assert.equal(tickets("Start <!-- a ticket\nstill the comment --> end.\n").length, 0);
});

test("AC-1154-2: WHEN MDX has href={\"L\"} or a template string THEN the link is found", () => {
  assert.equal(strays(`See it.[^a]\n\n<Link href={"${URL_}"}>Rainfall</Link>${NOTE}`, "post.mdx").length, 1);
  assert.equal(strays(`See it.[^a]\n\n<Link href={'${URL_}'}>Rainfall</Link>${NOTE}`, "post.mdx").length, 1);
  assert.equal(strays(`See it.[^a]\n\n<Link href={\`${URL_}\`}>Rainfall</Link>${NOTE}`, "post.mdx").length, 1);
});

test("AC-1154-3: WHEN a backtick fence's info string holds a backtick THEN the text after it stays checked", () => {
  assert.equal(strays(`See it.[^a]\n\n\`\`\`js \`x\`\nSee [Rainfall](${URL_}).\n${NOTE}`).length, 1);
  assert.equal(tickets("```js `x`\nOpen a ticket here.\n").length, 1);
  assert.equal(tickets("```js\nOpen a ticket here.\n```\n").length, 0);
});

test("AC-1154-3: WHEN a page opens with a --- rule and has another --- later THEN the text between stays checked", () => {
  assert.equal(strays(`---\n\nSee [Rainfall](${URL_}).[^a]\n\n---\n${NOTE}`).length, 1);
  assert.equal(tickets("---\n\nOpen a ticket here.\n\n---\n").length, 1);
  assert.equal(strays(`---\ncanonical: ${URL_}\n---\nHello.${NOTE}`).length, 0);
  assert.equal(tickets("---\ntitle: x\n---\nHello.\n").length, 0);
});

test("AC-1154-3: WHEN a Source: line sits in a fenced block inside a note THEN it doesn't count as a source", () => {
  const rules = (text) => checkText("post.md", text, { footnotes: true }).map((f) => f.rule);
  assert.ok(rules("A.[^a]\n\n[^a]: Rain\n\n    ```\n    Source: x\n    ```\n").includes("note-no-source"));
  assert.ok(rules("A.[^a]\n\n[^a]: ```\nSource: x\n```\n").includes("note-no-source"));
  assert.ok(!rules("A.[^a]\n\n[^a]: Rain\n\n    Source: x\n").includes("note-no-source"));
});

// Fix round 2 (#1154): the round-1 review's blockers. "Main passes" marks a case main got right and 842f3a6 broke.
const rules = (text, file = "post.md") => checkText(file, text, { footnotes: true }).map((f) => f.rule);
const count = (text, file) => strays(text, file).length;

test("AC-1154-1: WHEN a heading follows the line of an unclosed mid-line <!-- THEN it ends the paragraph and stays checked", () => {
  assert.equal(count(`Start <!-- oops\n# See [Rainfall](${URL_}).[^a]\nEnd. -->${NOTE}`), 1);
  assert.equal(tickets("Start <!-- oops\n# A ticket here\nEnd. -->\n").length, 1);
  assert.equal(tickets("Start <!-- oops\n- a ticket here\nEnd. -->\n").length, 1);
});

test("AC-1154-1: WHEN a comment opens a block in a list item or continues in its container THEN it still hides its text (main passes)", () => {
  assert.equal(count(`Intro.[^a]\n\n- <!-- hidden\n\n  See [Rainfall](${URL_}). -->${NOTE}`), 0);
  assert.equal(count(`Intro.[^a]\n\n1. Item\n\n    <!-- hidden\n\n    See [Rainfall](${URL_}). -->${NOTE}`), 0);
  assert.equal(count(`Intro.[^a]\n\n> a <!-- x\n> See [Rainfall](${URL_}). -->${NOTE}`), 0);
  assert.equal(tickets("Intro.\n\n- <!-- hidden\n\n  a ticket -->\n").length, 0);
  assert.equal(tickets("> a <!-- x\n> a ticket -->\n").length, 0);
  assert.equal(tickets("- a <!-- x\n  a ticket -->\n").length, 0);
});

test("AC-1154-1: WHEN a letter changes length in lower case (İ) THEN comment offsets still come from the text (main passes)", () => {
  const dotted = "İ".repeat(10);
  assert.equal(count(`${dotted}\n\nA <!-- hidden [Rainfall](${URL_})\nstill --> b[^a]\n\nnext${NOTE}`), 0);
  assert.equal(tickets(`${dotted}\n\nA <!-- hidden ticket\nstill --> b.\n\nNext.\n`).length, 0);
});

test("AC-1154-1: WHEN a letter changes length in lower case (İ) THEN a closed <script> before a link hides only itself", () => {
  assert.equal(count(`${"İ".repeat(10)} <script>x</script> See [Rainfall](${URL_}).[^a]${NOTE}`), 1);
});

test("AC-1154-2: WHEN an MDX tag's href is a relative path in quotes or a template string THEN the link is found", () => {
  const relative = "/reports/rainfall";
  const note = `\n\n[^a]: [Rainfall](${relative})\n`;
  assert.equal(count(`See it.[^a]\n\n<Link href={"${relative}"}>Rainfall</Link>${note}`, "post.mdx"), 1);
  assert.equal(count(`See it.[^a]\n\n<Link href={\`${relative}\`}>Rainfall</Link>${note}`, "post.mdx"), 1);
  assert.equal(count(`See it.[^a]\n\n<a href={\`${relative}\`}>Rainfall</a>${note}`, "post.mdx"), 1);
});

test("AC-1154-2: WHEN plain Markdown holds href={`…`} or a URL ending in } THEN it reads as main reads it (main passes)", () => {
  assert.equal(count(`See it.[^a]\n\n<Link href={\`${URL_}\`}>Rainfall</Link>${NOTE}`), 0);
  assert.ok(rules(`A.[^a]\n\n[^a]: href={\`${URL_}\`}\n`).includes("note-no-source"));
  const listed = checkText("post.md", "See https://e.org/x}.", { footnotes: true, sources: ["https://e.org/x}"] });
  assert.equal(listed.filter((f) => f.rule === "source-in-prose").length, 1);
});

// Fix round 3 (#1154): a component href that isn't a plain string leaves the tag to the bare-URL scan, as on main.
test("AC-1154-2: WHEN an MDX component's href is a conditional expression THEN a URL inside it is still found (main passes)", () => {
  assert.equal(count(`See it.[^a]\n\n<Link href={ok ? "${URL_}" : "/x"}>R</Link>${NOTE}`, "post.mdx"), 1);
});

test("AC-1154-2: WHEN an MDX component's href is a variable and another attribute holds the URL THEN the URL is still found (main passes)", () => {
  assert.equal(count(`See it.[^a]\n\n<Link href={x} data-u="${URL_}">R</Link>${NOTE}`, "post.mdx"), 1);
});

test("AC-1154-3: WHEN a leading --- rule has a blank line under it THEN the text before the next --- stays checked", () => {
  assert.equal(count(`---\n\nNote: see [Rainfall](${URL_}).[^a]\n\n---\n${NOTE}`), 1);
  assert.equal(tickets("---\n\nNote: open a ticket here.\n\n---\n").length, 1);
});

test("AC-1154-3: WHEN front matter holds a complex key (? key, : value) THEN it is still front matter (main passes)", () => {
  assert.equal(tickets("---\n? ticket\n: value\n---\nHello.\n").length, 0);
  assert.equal(count(`---\n? key\n: ${URL_}\n---\nHello.${NOTE}`), 0);
});

test("AC-1154-3: WHEN a backtick line's info string holds a backtick inside a comment THEN it is no fence and the text after it stays checked", () => {
  assert.equal(tickets("```lang <!-- `x` -->\nOpen a ticket here.\n").length, 1);
  assert.equal(count(`See it.[^a]\n\n\`\`\`lang <!-- \`x\` -->\nSee [Rainfall](${URL_}).\n${NOTE}`), 1);
});

test("AC-1154-3: WHEN a line in a note is indented past the note's own indent THEN it neither opens nor closes a fence", () => {
  assert.ok(rules("A.[^a]\n\n[^a]: Rain\n\n    ```\n        ```\n    Source: x\n    ```\n").includes("note-no-source"));
});

test("AC-1154-3: WHEN an 8-space backtick line sits in a note THEN a later Source: line still counts (main passes)", () => {
  assert.ok(!rules("A.[^a]\n\n[^a]: Rain\n\n        ```\n\n    Source: x\n").includes("note-no-source"));
});

// #1329, from the round-2 review of PR #1316: a flow value over lines, and the scan cache asked out of order.
test("AC-1329-1: WHEN front matter has tags: [a, then b] on the next line and a URL in a value THEN it is skipped (main before #1154 passes)", () => {
  assert.equal(count(`---\ntitle: Rain\ntags: [a,\nb]\ncanonical: ${URL_}\n---\nHello.${NOTE}`), 0);
  assert.equal(count(`---\nmeta: {a: "x]",\nb: 'y'}\nlinks:\n  - ${URL_}\n---\nHello.${NOTE}`), 0);
  assert.equal(tickets("---\ntags: [a,\nticket]\n---\nHello.\n").length, 0);
});

test("AC-1329-1: WHEN a bracket sits in a plain value or a flow closes THEN a later prose line still makes it no front matter", () => {
  assert.equal(tickets("---\ntitle: a [b\nOpen a ticket here.\n---\n").length, 1);
  assert.equal(tickets("---\ntags: [a,\nb]\nOpen a ticket here.\n---\n").length, 1);
});

test("AC-1329-1: WHEN a flow never closes before the closing rule THEN it is no front matter and its lines are checked as on main", () => {
  assert.equal(tickets("---\ntags: [a\nOpen a ticket here.\n---\n").length, 1);
  assert.equal(count(`---\ntitle: Rain\ntags: [a,\n${URL_}\n---\nHello.${NOTE}`), 1);
});

test("AC-1329-2: WHEN a cached scan is asked about an earlier offset THEN it answers the earlier boundary, never a stale one", () => {
  const shape = { depth: 0, indent: 0 };
  const ends = paragraphEnds("a\n\nb\n\nc");
  assert.equal(ends(3, shape), 4);
  assert.equal(ends(0, shape), 1);
  assert.equal(ends(2, shape), 4);
  assert.equal(ends(5, shape), Infinity);
  assert.equal(ends(0, shape), 1);
});

// Each shape at a size. The time is the best of several runs in CPU time, so a slow machine or a pause is no fault.
const shapes = (size) => {
  const rep = (s) => s.repeat(Math.ceil(size / s.length));
  return {
    "paragraphs with an unclosed mid-line comment": rep("a <!-- b\n\nc\n\n") + "-->\n",
    "a comment opened at the start of every line": rep("<!--\n") + "-->\n",
    "paragraphs full of source links": rep("[a](https://e.org/x) ") + "\n",
    "notes with fenced blocks": rep("[^a]: x\n\n    ```\n    Source: y\n    ```\n\n"),
    "many fences with a backtick in the info string": rep("```a`b\n"),
    "many <!-- openers on one long line": `a ${rep("x <!-- ")}\n\n-->\n`,
    "many <script> openers on one long line": `a ${rep("x <script> ")}\n\n</script>\n`,
  };
};
const cpu = () => cpuMicros(process.threadCpuUsage ?? process.cpuUsage);
// #1773: the thread clock can move in 4 ms ticks, so one 6 to 12 ms call reads 4, 8, 12 or 16 ms. Each sample
// times a batch of at least 50 ms (within 8% on that tick), sized on warmed runs as warmedSample in scan-growth.mjs.
const MIN_SAMPLE_CPU = 50_000, MAX_BATCH = 4_096, WARMUP_RUNS = 3;
/** Returns best(text, runs): the lowest CPU time per call over that many samples. batch(text, count) makes count calls. */
function sampler(batch) {
  const batches = new Map();
  const run = (text, count) => {
    const start = cpu();
    batch(text, count);
    return cpu() - start;
  };
  // Grows the batch until one sample reaches the floor; the count is kept for this text's later samples.
  const sample = (text) => {
    for (;;) {
      const count = batches.get(text), elapsed = run(text, count);
      if (Number.isFinite(elapsed) && elapsed >= MIN_SAMPLE_CPU) return elapsed / count;
      assert.ok(count < MAX_BATCH, `a sample stayed under ${MIN_SAMPLE_CPU} µs of CPU at ${count} calls per batch`);
      batches.set(text, count * 2);
    }
  };
  return async (text, runs) => {
    if (!batches.has(text)) {
      batches.set(text, 1);
      for (let i = 0; i < WARMUP_RUNS; i++) run(text, 1);
      sample(text);
      sample(text);
    }
    let low = Infinity;
    for (let i = 0; i < runs; i++) {
      await setImmediate();
      low = Math.min(low, sample(text));
    }
    return low;
  };
}
const best = sampler((text, count) => {
  for (let i = 0; i < count; i++) {
    checkText("x.md", text, { footnotes: true, sources: ["https://e.org/x"] });
    checkFiles(["x.md"], checksFrom({}), [], () => text);
  }
});
const half = shapes(400_000), full = shapes(800_000);
for (const name of Object.keys(half)) {
  test(`AC-1154-4: WHEN the input is ${name} and doubles from 400 KB to 800 KB THEN the time grows by at most 2.5 times`, async () => {
    await best(half[name], 1);
    let ratio = Infinity;
    // A noisy pair gets two more tries: the ratio is about 2 on a linear path and 4 on a quadratic one.
    for (let i = 0; i < 3 && ratio > 2.5; i++) ratio = (await best(full[name], 5)) / (await best(half[name], 5));
    assert.ok(ratio <= 2.5, `${name}: 800 KB took ${ratio.toFixed(2)} times as long as 400 KB`);
  });
}

// #1773: stand-in scans prove the measuring code above still tells linear from quadratic growth. Each call
// stays short (about 3 ms or less), so only a batched sample reads it on a coarse clock. They do arithmetic on the
// text's length and never read the text: reading it made 800 KB cost twice as much per character as 400 KB.
let sink = 0;
// size steps: 400,000 at 400 KB and 800,000 at 800 KB.
const linear = (text, count) => {
  for (let k = 0; k < count; k++) {
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + i) | 0;
    sink ^= h;
  }
};
// (size / 1,000)² steps: 160,000 at 400 KB and 640,000 at 800 KB.
const quadratic = (text, count) => {
  const side = text.length / 1_000;
  for (let k = 0; k < count; k++) {
    let h = 0;
    for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) h = (h * 31 + i + j) | 0;
    sink ^= h;
  }
};
// The same warm-up, best of 5 and up to three tries as AC-1154-4, through the same sampler.
async function growth(batch) {
  const measure = sampler(batch);
  const small = "x".repeat(400_000), large = "x".repeat(800_000);
  await measure(small, 1);
  let ratio = Infinity;
  for (let i = 0; i < 3 && ratio > 2.5; i++) ratio = (await measure(large, 5)) / (await measure(small, 5));
  assert.ok(Number.isInteger(sink));
  // A sample that reads 0 gives Infinity or NaN, which is no reading of growth.
  assert.ok(Number.isFinite(ratio), `the stand-in's ratio read ${ratio}`);
  return ratio;
}

test("AC-1773-2: WHEN the measuring code samples a stand-in whose work grows with the square of its size THEN the ratio is over 2.5 and the check fails", async (t) => {
  const ratio = await growth(quadratic);
  t.diagnostic(`quadratic stand-in: ${ratio.toFixed(2)} times`);
  assert.ok(ratio > 2.5, `quadratic stand-in: 800 KB took only ${ratio.toFixed(2)} times as long as 400 KB`);
});

test("AC-1773-2: WHEN the measuring code samples a stand-in that does linear work THEN the ratio is at most 2.5", async (t) => {
  const ratio = await growth(linear);
  t.diagnostic(`linear stand-in: ${ratio.toFixed(2)} times`);
  assert.ok(ratio <= 2.5, `linear stand-in: 800 KB took ${ratio.toFixed(2)} times as long as 400 KB`);
});

test("AC-1773-3: WHEN a batch can't reach 50 ms of CPU within the cap THEN the measuring code fails the test", async () => {
  await assert.rejects(sampler(() => {})("x", 1), /a sample stayed under 50000 µs of CPU at 4096 calls per batch/);
});
