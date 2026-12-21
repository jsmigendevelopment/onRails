// #3957 slice 1 (M1): keep the target user and success criteria in the short vision form.
//
// Task: at kickoff, `idea` starts `kickoff/vision.md` from its templates/vision.md, and a later session reads the filled
// form back for who it is for and how success will be checked. That task reads the template alone (it links no other
// file), so its cost is the template's bytes: 413 B on aimain ca1dc10d, the same in both host trees.
//
// The cut is layout only: no blank line between a heading and its fields (but under "What this is NOT", whose empty
// bullet the older vision test pins with its blank line), and a shorter table delimiter row. Every heading, field,
// prompt and platform alternative is unchanged. The template is not loaded at startup.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const TREES = [".agents/skills", ".claude/skills"];
const VISION = "idea/templates/vision.md";
const read = (tree) => readFileSync(new URL(`../../${tree}/${VISION}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
const BYTES_BEFORE = 413;

const HEADINGS = ["# Vision", "## The problem", "## Who it's for", "## What success looks like", "## What this is NOT", "## Platforms"];
const FIELDS = ["- Who has it:", "- What they do today instead:", "- Why that falls short:", "- In one month:", "- In one year:"];

// One user, distinct month and year outcomes, the current alternative, two exclusions and the platforms.
const SAMPLE = {
  summary: "Tally lets a solo bookkeeper send clients one monthly statement.",
  who: "a solo bookkeeper with about twenty clients",
  alternative: "a spreadsheet per client and emailed PDFs",
  short: "every statement is rebuilt by hand",
  user: { type: "Bookkeeper", want: "send all statements in one sitting", often: "monthly" },
  month: "one bookkeeper sends every statement from Tally",
  year: "fifty bookkeepers, no spreadsheets left",
  not: ["tax filing", "payroll"],
  platforms: "Web.",
};

/** Fills the template the way the planner does: an answer after each field, one row, one bullet per exclusion. */
function fill(t, v) {
  return t
    .replace(/^> .+$/m, `> ${v.summary}`)
    .replace("- Who has it:\n", `- Who has it: ${v.who}\n`)
    .replace("- What they do today instead:\n", `- What they do today instead: ${v.alternative}\n`)
    .replace("- Why that falls short:\n", `- Why that falls short: ${v.short}\n`)
    .replace("|  |  |  |\n", `| ${v.user.type} | ${v.user.want} | ${v.user.often} |\n`)
    .replace("- In one month:\n", `- In one month: ${v.month}\n`)
    .replace("- In one year:\n", `- In one year: ${v.year}\n`)
    .replace("## What this is NOT\n\n- \n", `## What this is NOT\n\n${v.not.map((n) => `- ${n}\n`).join("")}`)
    .replace(/^Web \/ .+$/m, v.platforms);
}

/** What the next session recovers from the filled form, reading nothing else. */
function recover(text) {
  const section = (h) => text.split(`\n${h}\n`)[1]?.split(/\n## /)[0] ?? "";
  const field = (h, f) => section(h).match(new RegExp(`^- ${f}: (.+)$`, "m"))?.[1];
  const rows = section("## Who it's for").split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| User type"));
  return {
    who: field("## The problem", "Who has it"),
    alternative: field("## The problem", "What they do today instead"),
    users: rows.map((l) => l.split("|").slice(1, -1).map((c) => c.trim())),
    month: field("## What success looks like", "In one month"),
    year: field("## What success looks like", "In one year"),
    not: [...section("## What this is NOT").matchAll(/^- (.+)$/gm)].map((m) => m[1]),
    platforms: section("## Platforms").trim(),
  };
}

test("#3957 s1: both hosts read the same short vision form with every heading and field", () => {
  const [source, copy] = TREES.map(read);
  assert.equal(copy, source, "the .claude copy matches the .agents copy");
  const at = HEADINGS.map((h) => source.split("\n").indexOf(h));
  assert.ok(at.every((i) => i >= 0), "keeps every heading");
  assert.deepEqual([...at].sort((a, b) => a - b), at, "headings keep their order");
  for (const f of FIELDS) assert.ok(source.split("\n").includes(f), `keeps the field ${f}`);
  assert.ok(source.includes("| User type | What they want | How often |"), "keeps the user table columns");
  assert.ok(source.includes("Web / iOS / Android / desktop / CLI / other. Set by the tech grill."), "keeps the platform choices");
  assert.ok(bytes(source) < BYTES_BEFORE, `vision.md is ${bytes(source)} B, under ${BYTES_BEFORE} B on the base`);
});

test("#3957 s1: WHEN one user is filled with distinct month and year outcomes THEN the next session recovers them", () => {
  for (const tree of TREES) {
    const got = recover(fill(read(tree), SAMPLE));
    const u = SAMPLE.user;
    assert.deepEqual(got.users, [[u.type, u.want, u.often]], `${tree}: one target user, with what they want and how often`);
    assert.equal(got.who, SAMPLE.who, `${tree}: who has the problem`);
    assert.equal(got.month, SAMPLE.month, `${tree}: the one-month outcome`);
    assert.equal(got.year, SAMPLE.year, `${tree}: the one-year outcome`);
    assert.notEqual(got.month, got.year, `${tree}: the two horizons stay distinct`);
    assert.equal(got.alternative, SAMPLE.alternative, `${tree}: the current alternative`);
    assert.deepEqual(got.not, SAMPLE.not, `${tree}: every exclusion`);
    assert.equal(got.platforms, SAMPLE.platforms, `${tree}: the platform answer`);
  }
});

test("#3957 s1 catches: a dropped horizon, alternative or exclusion, or a stale host copy", () => {
  const t = read(TREES[0]);
  const cuts = [
    ["dropped one-year horizon", t.replace("- In one year:\n", "")],
    ["dropped current alternative", t.replace("- What they do today instead:\n", "")],
    ["dropped exclusions bullet", t.replace("## What this is NOT\n\n- \n", "## What this is NOT\n")],
  ];
  for (const [name, cut] of cuts) assert.notDeepEqual(recover(fill(cut, SAMPLE)), recover(fill(t, SAMPLE)), `${name} is caught`);
  assert.notEqual(t.replace("falls short", "fails"), read(TREES[1]), "a differing host copy is caught");
});
