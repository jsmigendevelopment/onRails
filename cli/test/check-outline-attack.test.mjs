// #1114 self-attack: ways a changed opener could pass `opener`, ways `ready` could pass without research inside the
// project or without the person's approval below Full, the time each input shape takes, and the scripts' own text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openerLines, readyLines } from "../../.agents/tools/writing/scripts/check-outline.mjs";
import { invisible } from "../../.agents/tools/writing/scripts/prose-rules.mjs";
import { POST, outline } from "./check-outline-helpers.mjs";
import { tmp } from "./helpers.mjs";
import { repsFor } from "./timing-reps.mjs";

const changed = {
  "a Cyrillic look-alike letter": POST.replace("Plain", "Pl\u0430in"),
  "a zero-width space inside a word": POST.replace("Plain", "Pla\u200Bin"),
  "a no-break space for a space": POST.replace("Plain words", "Plain\u00A0words"),
  "a trailing no-break space": POST.replace("first line.", "first line.\u00A0"),
  "a byte order mark inside the line": POST.replace("Plain", "\uFEFFPlain"),
  "a tab for a space": POST.replace("Plain words", "Plain\twords"),
  "two spaces for one": POST.replace("Plain words", "Plain  words"),
  "a lone carriage return splitting a line": POST.replace("words, first", "words,\rfirst"),
  "a line separator inside a line": POST.replace("words, first", "words,\u2028first"),
  "a dotless i look-alike": POST.replace("Plain", "Pla\u0131n"),
  "a combining mark": POST.replace("Plain", "Pla\u0300in"),
  "the opener indented as code": POST.replace("Plain words", "    Plain words"),
  "the opener turned into a setext title": "Plain words, first line.\n===\n\nThe second line says what you get.\n",
  "the opener only in an HTML comment above a new opening": `<!--\nPlain words, first line.\nThe second line says what you get.\n-->\n# A post\n\nOther words.\n`,
  "the opener only in the front matter": "---\nopener: |\n  Plain words, first line.\n  The second line says what you get.\n---\n# A post\n\nOther words.\n",
  "front matter that never closes": `---\ntitle: A post\n${POST}`,
  "an import between the title and the opener": `# A post\n\nimport X from "x";\n${POST.slice("# A post\n\n".length)}`,
  "an export above the title whose bracket never closes": `export const meta = {\n${POST}`,
  "a second title line before the opener": POST.replace("# A post\n", "# A post\n# Plain words, first line.\n"),
  "the opener in a fence": POST.replace("Plain words", "```\nPlain words"),
};
for (const [name, post] of Object.entries(changed)) {
  test(`AC-1114-6 self-attack: WHEN the post's opening has ${name} THEN opener fails`, () => {
    const r = openerLines(outline(), post);
    assert.equal(r.ok, false, r.lines.join("\n"));
    assert.ok(r.lines.at(-1).startsWith("ask for a fresh decision on the opener") || /^(?:unreadable|missing|duplicate):/.test(r.lines[0]), r.lines.join("\n"));
  });
}

test("AC-1114-5 self-attack: WHEN only the file's encoding mark or line endings differ THEN opener passes", () => {
  assert.equal(openerLines(`\uFEFF${outline().replace(/\n/g, "\r\n")}`, `\uFEFF${POST.replace(/\n/g, "\r")}`).ok, true);
});

const opener = "opener: |\n  Plain words, first line.\n  The second line says what you get.\n";
const outlines = {
  "the opener given twice, the second changed": `---\n${opener}opener: |\n  Other words.\n---\n`,
  "a quoted key given twice": `---\n${opener}"opener": |\n  Other words.\n---\n`,
  "a folded block": "---\nopener: >\n  Plain words, first line.\n  The second line says what you get.\n---\n",
  "a block indented with a tab": "---\nopener: |\n\tPlain words, first line.\n---\n",
  "a block line at the margin": "---\nopener: |\nPlain words, first line.\n---\n",
  "an alias": "---\nopener: *approved\n---\n",
  "a plain value over two lines": "---\nopener: Plain words, first line.\n  The second line says what you get.\n---\n",
  "a quoted value with an unknown escape": '---\nopener: "Plain words, first \\u006Cine."\n---\n',
  "front matter that never closes": `---\n${opener}`,
};
for (const [name, text] of Object.entries(outlines)) {
  test(`AC-1114-1 self-attack: WHEN the outline has ${name} THEN opener and ready both fail`, () => {
    assert.equal(openerLines(text, POST).ok, false, name);
    const r = readyLines(text, { root: tmp("onrails-outline-"), stack: "- **Level:** full\n" });
    assert.equal(r.ok, false, name);
    assert.match(r.lines.join("\n"), /^(?:unreadable|duplicate): /m, name);
  });
}

/** A project with research inside it and a file outside it; returns { root, outside }. */
function layout() {
  const base = tmp("onrails-outline-");
  const root = join(base, "project");
  mkdirSync(join(root, "docs/research"), { recursive: true });
  writeFileSync(join(root, "docs/research/topic.md"), "# Research\n");
  writeFileSync(join(root, "docs/research/empty.md"), "");
  writeFileSync(join(base, "outside.md"), "# Elsewhere\n");
  return { root, outside: join(base, "outside.md") };
}
const readyWith = (root, research, approved_by = "person") => readyLines(outline({ research, approved_by }), { root, stack: "- **Level:** recommended\n" });

test("AC-1114-2 self-attack: WHEN research is outside the project, empty, a folder or not a path THEN ready fails naming it", () => {
  const { root, outside } = layout();
  const cases = ["../outside.md", "docs/../../outside.md", "docs\\..\\..\\outside.md", outside, outside.replace(/\\/g, "/"), "~/outside.md", "file:///outside.md",
    "C:\\outside.md", "\\\\server\\share\\outside.md", "/outside.md", "docs/research/empty.md", "docs/research", "<the research file>"];
  for (const research of cases) {
    const r = readyWith(root, research);
    assert.equal(r.ok, false, research);
    assert.match(r.lines[0], /^(?:outside the project: research |missing: research)/, research);
  }
  assert.equal(readyWith(root, "./docs/research/topic.md").ok, true);
});

test("AC-1114-2 self-attack: WHEN research is a link inside the project to a file outside it THEN ready fails", (t) => {
  const { root, outside } = layout();
  try {
    symlinkSync(outside, join(root, "docs/research/link.md"));
  } catch (error) {
    t.skip(`making a symlink needs extra rights here (${error.code})`);
    return;
  }
  const r = readyWith(root, "docs/research/link.md");
  assert.deepEqual([r.ok, r.lines[0].split(" (")[0]], [false, "outside the project: research docs/research/link.md"]);
});

test("AC-1114-4 self-attack: WHEN approved_by is quoted, recased, hidden-character or given twice THEN below Full ready never passes", () => {
  const { root } = layout();
  for (const by of ['"AI pick, not reviewed"', "'AI pick, not reviewed'", "Person", "per\u200Bson", "person\u00A0", "AI pick", "yes"]) {
    assert.equal(readyWith(root, "docs/research/topic.md", by).ok, false, by);
  }
  const twice = outline().replace("approved_by: person", "approved_by: AI pick, not reviewed\napproved_by: person");
  assert.equal(readyLines(twice, { root, stack: "- **Level:** recommended\n" }).ok, false);
  assert.equal(readyLines(outline({ approved_by: "AI pick, not reviewed" }), { root, stack: "- **Level:** fullish\n" }).ok, false);
});

// Each input shape at a given size. A shape that grows by repeating a piece repeats it to about `size` characters.
function shapes(size) {
  const rep = (s) => s.repeat(Math.ceil(size / s.length));
  const front = (body) => `---\nresearch: x\n${body}---\n`;
  return {
    "a post with one long line": [outline(), `# T\n\n${rep("word ")}\n`],
    "a post of blank lines": [outline(), `# T\n${rep("\n")}x\n`],
    "a post with long front matter": [outline(), `---\n${rep("k: v\n")}---\n${POST}`],
    "a post of import lines": [outline(), `${rep('import a from "a";\n')}${POST}`],
    "an import whose brackets never close": [outline(), `import {\n${rep("{ a,\n")}`],
    "a post line of spaces": [outline(), `# T\n\n${rep(" ")}x\n`],
    "a long setext underline": [outline(), `T\n${rep("=")}x\n`],
    "a long opener that matches": [outline({ opener: rep("Words here.\n").trim() }), `# T\n\n${rep("Words here.\n")}`],
    "a long opener with one change": [outline({ opener: rep("words ").trim() }), `# T\n\n${rep("words ").replace("words", "other")}\n`],
    "a value full of spaced hashes": [front(`approved_by: ${rep("a #")}\n`), POST],
    "an unclosed quoted value of escapes": [front(`approved_by: "${rep("\\\\")}\n`), POST],
    "many keys": [front(rep("key: value\n")), POST],
    "front matter that never closes": [`---\n${rep("a: b\n")}`, POST],
    "a key line without a colon": [front(rep("a")), POST],
  };
}
const small = shapes(400_000), large = shapes(1_600_000);
const ROOT = tmp("onrails-outline-");
// The time of one check of both modes, as the mean of `reps` checks in a row.
const time = ([text, post], reps) => {
  const started = performance.now();
  for (let i = 0; i < reps; i++) {
    openerLines(text, post);
    readyLines(text, { root: ROOT, stack: null });
  }
  return (performance.now() - started) / reps;
};
for (const name of Object.keys(small)) {
  test(`AC-1114-5 timing: WHEN the input is ${name} THEN 1.6 MB takes at most 8 times as long as 400 KB, and under 10 seconds`, async () => {
    // As in check-notes-attack.test.mjs: four times the input takes about 4 times as long on a linear path and 16 on a
    // quadratic one. Each sample repeats the check until the 400 KB one lasts about 150 ms, so both sizes span many of
    // the scheduler's time slices; the best of at least three samples of each, taken in turn, and up to nine while the
    // ratio is over.
    const reps = await repsFor((n) => time(small[name], n), 150);
    let base = Infinity, grown = Infinity;
    for (let i = 0; i < 9 && (i < 3 || (grown / base > 8 && grown < 10_000)); i++) {
      base = Math.min(base, time(small[name], reps));
      grown = Math.min(grown, time(large[name], reps));
    }
    assert.ok(grown / base <= 8, `400 KB ${base.toFixed(1)} ms, 1.6 MB ${grown.toFixed(1)} ms, ${reps} a sample`);
    assert.ok(grown < 10_000, `1.6 MB ${Math.round(grown)} ms`);
  });
}

// The time of openerLines alone, as the mean of `reps` checks in a row.
const timeOpener = ([text, post], reps) => {
  const started = performance.now();
  for (let i = 0; i < reps; i++) openerLines(text, post);
  return (performance.now() - started) / reps;
};
test("AC-1770-2 timing: WHEN openerLines alone runs on a long opener with one change THEN 1.6 MB takes at most 5 times as long as 400 KB", async () => {
  // #1770: the AC-1114-5 sampling, on the opener check only, so the "differs" path has no ready time to hide behind.
  const name = "a long opener with one change";
  const reps = await repsFor((n) => timeOpener(small[name], n), 150);
  let base = Infinity, grown = Infinity;
  for (let i = 0; i < 9 && (i < 3 || grown / base > 5); i++) {
    base = Math.min(base, timeOpener(small[name], reps));
    grown = Math.min(grown, timeOpener(large[name], reps));
  }
  assert.ok(grown / base <= 5, `400 KB ${base.toFixed(1)} ms, 1.6 MB ${grown.toFixed(1)} ms, ${reps} a sample`);
});

test("#1114 pitfall: WHEN the outline scripts, templates and tests are read THEN they hold no hidden character", () => {
  const skill = "../../.agents/tools/writing/";
  const paths = ["scripts/check-outline.mjs", "scripts/outline-read.mjs", "references/blog.md", "templates/post-outline.md", "templates/section-brief.md", "templates/figure-brief.md"]
    .map((p) => (p.startsWith("scripts/") ? skill : "../../.agents/docs/writing-for-people/") + p);
  for (const path of [...paths, "./check-outline.test.mjs", "./check-outline-attack.test.mjs", "./check-outline-helpers.mjs"]) {
    const text = readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
    assert.deepEqual(invisible(path, text, "block"), [], path);
  }
});
