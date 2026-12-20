// #3246 slice 1 (M1): recover the target user and success criteria from `docs/vision.md` in fewer bytes.
//
// Task: a returning planner reopens `kickoff/vision.md` (written from `idea`'s templates/vision.md) and needs who it is
// for, what they do today instead, how often each audience would use it, both success horizons and what it is not.
// The task reads the template alone: it names no other file or step the reader must open. Task cost = its bytes.
//
// The cut is wording only: a shorter intro prompt, "Why that falls short", the usage column header "How often" and
// "Set by the tech grill". Every heading, field, row, platform alternative and horizon stays. The template is not
// loaded at startup, so startup bytes are unchanged (`node scripts/lean/context-size.mjs --json` measures that).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const VISION = "idea/templates/vision.md";
// The template's UTF-8 bytes on aimain before this slice (ce1270f5), the same in both trees.
const BYTES_BEFORE = 452;

// Stable headings, in order: `research`'s known.mjs reads the title, people and later steps find sections by these.
const HEADINGS = ["# Vision", "## The problem", "## Who it's for", "## What success looks like", "## What this is NOT", "## Platforms"];

// What the template must keep inline: every field, choice and alternative the planner fills or recovers.
const INLINE = [
  "> One paragraph: what this is, who it's for, why it must exist.",
  "- Who has it:",
  "- What they do today instead:",
  "- Why that falls short:",
  "| User type | What they want | How often |",
  "|  |  |  |",
  "- In one month:",
  "- In one year:",
  "## What this is NOT\n\n- \n",
  "Web / iOS / Android / desktop / CLI / other.",
  "Set by the tech grill.",
];

/** UTF-8 bytes of a kit file, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");
const missing = (text) => [...HEADINGS.map((h) => `${h}\n`), ...INLINE].filter((s) => !text.includes(s));

/** Fills the template the way a planner would: answers after each field, one table row per audience. */
function fill(template, v) {
  let text = template.replace(/^> .+$/m, `> ${v.summary}`);
  for (const [field, answer] of Object.entries(v.problem)) text = text.replace(`- ${field}:\n`, `- ${field}: ${answer}\n`);
  text = text.replace("|  |  |  |\n", v.users.map((u) => `| ${u.type} | ${u.want} | ${u.often} |\n`).join(""));
  text = text.replace("- In one month:\n", `- In one month: ${v.month}\n`).replace("- In one year:\n", `- In one year: ${v.year}\n`);
  text = text.replace("## What this is NOT\n\n- \n", `## What this is NOT\n\n${v.not.map((n) => `- ${n}\n`).join("")}`);
  return text.replace(/^Web \/ .+$/m, v.platforms);
}

/** What a returning planner recovers from a filled vision.md, reading nothing else. */
function recover(text) {
  const section = (h) => text.split(`\n${h}\n`)[1]?.split(/\n## /)[0] ?? "";
  const field = (h, f) => section(h).match(new RegExp(`^- ${f}: (.+)$`, "m"))?.[1];
  const header = section("## Who it's for").match(/^\| User type \| .+$/m)?.[0].split("|").slice(1, -1).map((c) => c.trim());
  return {
    columns: header,
    alternative: field("## The problem", "What they do today instead"),
    users: [...section("## Who it's for").matchAll(/^\| (?!User type \|)(?!---)([^|]+?) \| ([^|]+?) \| ([^|]+?) \|$/gm)]
      .map((m) => ({ type: m[1], want: m[2], often: m[3] })),
    month: field("## What success looks like", "In one month"),
    year: field("## What success looks like", "In one year"),
    not: [...section("## What this is NOT").matchAll(/^- (.+)$/gm)].map((m) => m[1]),
  };
}

// A realistic prompt (two audiences with different usage) and a nearby alternative (one audience, a third exclusion
// and a different platform), each as the planner would fill the template.
const CASES = [
  {
    prompt: "A rota app: shift workers swap shifts daily, the manager approves weekly",
    vision: {
      summary: "Rota lets a small cafe's staff swap shifts without a group chat.",
      problem: { "Who has it": "cafe staff and their manager", "What they do today instead": "a WhatsApp group and a paper rota", "Why that falls short": "swaps get lost" },
      users: [{ type: "Shift worker", want: "swap a shift fast", often: "daily" }, { type: "Manager", want: "approve swaps in one place", often: "weekly" }],
      month: "one cafe runs its rota here", year: "ten cafes, no paper rota",
      not: ["payroll", "hiring"],
      platforms: "Web, then iOS.",
    },
  },
  {
    prompt: "Same rota app, but only the manager uses it, and it is a desktop tool",
    vision: {
      summary: "Rota lets a cafe manager plan shifts in one place.",
      problem: { "Who has it": "a cafe manager", "What they do today instead": "a spreadsheet", "Why that falls short": "no history of changes" },
      users: [{ type: "Manager", want: "plan the week", often: "weekly" }],
      month: "the manager plans one month here", year: "no spreadsheet left",
      not: ["payroll", "hiring", "staff logins"],
      platforms: "Desktop.",
    },
  },
];

test("AC-12-1: host copies are identical and keep every heading, field, alternative and horizon", () => {
  const copies = TREES.map((tree) => read(tree, VISION));
  assert.equal(copies[0], copies[1], "the two host copies are byte-identical");
  for (const [i, text] of copies.entries()) {
    assert.deepEqual(missing(text), [], `${TREES[i]}: nothing required is missing`);
    const order = HEADINGS.map((h) => text.indexOf(`${h}\n`));
    assert.deepEqual([...order].sort((a, b) => a - b), order, `${TREES[i]}: headings keep their order`);
  }
});

test("AC-12-1: WHEN a planner resumes a vision with two audiences THEN alternatives, frequency, both horizons and exclusions remain", () => {
  for (const tree of TREES) {
    const template = read(tree, VISION);
    for (const { prompt, vision } of CASES) {
      const got = recover(fill(template, vision));
      assert.deepEqual(got.columns, ["User type", "What they want", "How often"], `${tree} "${prompt}": the usage column is still asked for`);
      assert.equal(got.alternative, vision.problem["What they do today instead"], `${tree} "${prompt}": the current alternative`);
      assert.deepEqual(got.users, vision.users, `${tree} "${prompt}": every audience with its want and frequency`);
      assert.equal(got.month, vision.month, `${tree} "${prompt}": the one-month horizon`);
      assert.equal(got.year, vision.year, `${tree} "${prompt}": the one-year horizon`);
      assert.deepEqual(got.not, vision.not, `${tree} "${prompt}": every exclusion`);
    }
    assert.equal(recover(fill(template, CASES[0].vision)).users.length, 2, `${tree}: two audiences stay two rows`);
  }
});

test("AC-12-1: the task reads only the template, now smaller than before", () => {
  for (const tree of TREES) {
    const after = bytes(tree, VISION);
    assert.ok(after < BYTES_BEFORE, `${tree}: vision.md ${after} B < ${BYTES_BEFORE} B`);
    assert.deepEqual([...read(tree, VISION).matchAll(/`([^`]+\.md)`|\]\(([^)]+)\)/g)], [], `${tree}: no linked step to read`);
  }
});

test("AC-12-1 catches: a shorter template that drops a choice or instruction, or differing host copies", () => {
  const text = read(TREES[0], VISION);
  const cuts = [
    ["a dropped current alternative", text.replace("- What they do today instead:\n", "")],
    ["a dropped usage column", text.replace(" How often |", "").replace("|---|---|---|", "|---|---|")],
    ["a dropped one-month horizon", text.replace("- In one month:\n", "")],
    ["a dropped one-year horizon", text.replace("- In one year:\n", "")],
    ["a dropped exclusions bullet", text.replace("## What this is NOT\n\n- \n", "## What this is NOT\n\n")],
    ["a dropped platform alternative", text.replace(" / CLI", "")],
    ["a dropped tech-grill hand-off", text.replace(" Set by the tech grill.", "")],
    ["a dropped intro prompt", text.replace("> One paragraph: what this is, who it's for, why it must exist.\n\n", "")],
    ["a renamed heading", text.replace("## What this is NOT", "## Out")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(Buffer.byteLength(cut) < Buffer.byteLength(text), `${name} is shorter`);
    assert.notDeepEqual(missing(cut), [], `${name} is caught`);
  }
  const drifted = text.replace("falls short", "fails");
  assert.notEqual(drifted, read(TREES[1], VISION), "a differing host copy is caught by the identity check");
});
