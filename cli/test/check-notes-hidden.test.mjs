// #1154, from the review of PR #1153: text a reader sees that the notes check or the prose check treated as hidden.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { checkText } from "../../.agents/skills/writing-for-people/scripts/check-notes.mjs";
import { checkFiles } from "../../.agents/skills/writing-for-people/scripts/check-prose.mjs";
import { checksFrom } from "../../.agents/skills/writing-for-people/scripts/prose-config.mjs";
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

// Each shape at a size. The time is the best of several runs in CPU time, so a slow machine or a pause is no fault.
const shapes = (size) => {
  const rep = (s) => s.repeat(Math.ceil(size / s.length));
  return {
    "paragraphs with an unclosed mid-line comment": rep("a <!-- b\n\nc\n\n") + "-->\n",
    "a comment opened at the start of every line": rep("<!--\n") + "-->\n",
    "paragraphs full of source links": rep("[a](https://e.org/x) ") + "\n",
    "notes with fenced blocks": rep("[^a]: x\n\n    ```\n    Source: y\n    ```\n\n"),
    "many fences with a backtick in the info string": rep("```a`b\n"),
  };
};
const cpu = () => cpuMicros(process.threadCpuUsage ?? process.cpuUsage);
async function best(text, runs) {
  let low = Infinity;
  for (let i = 0; i < runs; i++) {
    await setImmediate();
    const start = cpu();
    checkText("x.md", text, { footnotes: true, sources: ["https://e.org/x"] });
    checkFiles(["x.md"], checksFrom({}), [], () => text);
    low = Math.min(low, cpu() - start);
  }
  return low;
}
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
