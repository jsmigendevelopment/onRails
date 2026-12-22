// #4147 slice 5 (M14): give the owner a before and after example of a filled vision.
//
// Task: at kickoff, `idea` starts `kickoff/vision.md` from its templates/vision.md. A maintainer fills it from a short
// note-taking pitch, and the owner should see, in the completed form alone, what was forgotten before, what the saved
// note looks like after, and one way to tell the idea worked. The template's "- Proof:" field under "What success
// looks like" holds that one check; without it a filled vision can name horizons and still show no observable outcome.
//
// The worked example below is the reusable part: the Notes pitch from the issue, filled field by field. It is
// disposable product content, kept in this test so another project can copy the shape without inheriting the app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Every tracked copy of the template: the two host trees and the kit's two copies.
const COPIES = [
  ".agents/skills",
  ".claude/skills",
  "plugin/cli/kit/files/core/.agents/skills",
  "plugin/cli/kit/files/core/.claude/skills",
].map((tree) => `${tree}/idea/templates/vision.md`);
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const PITCH = "Save Buy milk and find it again after reopening. Sharing can wait.";
const ITEM = "Buy milk";

// The Notes pitch, filled the way a maintainer fills the template: an answer after each field.
const NOTES = {
  summary: "Notes keeps a quick reminder, like Buy milk, where you can find it again after reopening the app.",
  who: "someone who jots down errands on the go",
  before: "a scribbled reminder that gets lost, so Buy milk is forgotten at the shop",
  short: "nothing keeps the reminder once the paper or chat scrolls away",
  user: { type: "Errand runner", want: "save a reminder and find it later", often: "daily" },
  month: "Buy milk is a saved note, visible in the list after reopening the app",
  year: "every errand reminder lives in Notes, none on paper",
  proof: "close and reopen the app: the Buy milk note is still on screen",
  not: ["sharing notes with others (it can wait)"],
  platforms: "Web.",
};

/** Fills the template field by field; a field the template lacks stays unfilled. */
function fill(t, v) {
  return t
    .replace(/^> .+$/m, `> ${v.summary}`)
    .replace("- Who has it:\n", `- Who has it: ${v.who}\n`)
    .replace("- What they do today instead:\n", `- What they do today instead: ${v.before}\n`)
    .replace("- Why that falls short:\n", `- Why that falls short: ${v.short}\n`)
    .replace("|  |  |  |\n", `| ${v.user.type} | ${v.user.want} | ${v.user.often} |\n`)
    .replace("- In one month:\n", `- In one month: ${v.month}\n`)
    .replace("- In one year:\n", `- In one year: ${v.year}\n`)
    .replace("- Proof:\n", `- Proof: ${v.proof}\n`)
    .replace("## What this is NOT\n\n- \n", `## What this is NOT\n\n${v.not.map((n) => `- ${n}\n`).join("")}`)
    .replace(/^Web \/ .+$/m, v.platforms);
}

/** What the owner reads back from the completed vision: the before, the after and the check, nothing else opened. */
function beforeAndAfter(text) {
  const section = (h) => text.split(`\n${h}\n`)[1]?.split(/\n## /)[0] ?? "";
  const field = (h, f) => section(h).match(new RegExp(`^- ${f}: (.+)$`, "m"))?.[1];
  return {
    before: field("## The problem", "What they do today instead"),
    after: field("## What success looks like", "In one month"),
    proof: field("## What success looks like", "Proof"),
    not: [...section("## What this is NOT").matchAll(/^- (.+)$/gm)].map((m) => m[1]),
  };
}

/** The owner's three questions: was the item forgotten, is it now a visible saved note, and how to tell it worked. */
function problems(got) {
  const out = [];
  if (!got.before?.includes(ITEM) || !/forgot|lost/i.test(got.before)) out.push("no forgotten item before");
  if (!got.after?.includes(ITEM) || !/saved/i.test(got.after) || !/visible|on screen/i.test(got.after)) out.push("no visible saved note after");
  if (!got.proof || !got.proof.includes(ITEM) || !/reopen/i.test(got.proof) || !/on screen|visible/i.test(got.proof)) out.push("no way to tell it worked");
  return out;
}

test("AC-5: every tracked copy of the vision template is identical and asks for one proof under success", () => {
  const [source, ...rest] = COPIES.map(read);
  for (const [i, copy] of rest.entries()) assert.equal(copy, source, `${COPIES[i + 1]} matches ${COPIES[0]}`);
  const success = source.split("\n## What success looks like\n")[1]?.split(/\n## /)[0] ?? "";
  assert.ok(success.split("\n").includes("- Proof:"), "the success section asks for one observable proof");
});

test("AC-5: WHEN a maintainer fills the vision from a note-taking pitch THEN the completed example pairs the forgotten item with a visible saved note and one way to tell it worked", () => {
  assert.ok(PITCH.includes(ITEM), "the example is filled from the issue's Notes pitch");
  for (const path of COPIES) {
    const completed = fill(read(path), NOTES);
    const got = beforeAndAfter(completed);
    assert.deepEqual(problems(got), [], `${path}: the completed example answers all three`);
    assert.equal(got.before, NOTES.before, `${path}: before, the item is forgotten`);
    assert.equal(got.after, NOTES.month,`${path}: after, the same item is a visible saved note`);
    assert.equal(got.proof, NOTES.proof, `${path}: one way to tell the idea worked`);
    assert.ok(got.not.some((n) => /sharing/i.test(n)), `${path}: sharing, which can wait, stays out`);
  }
});

test("AC-5 catches: a vision with no observable outcome", () => {
  const t = read(COPIES[0]);
  const noProofField = beforeAndAfter(fill(t.replace("- Proof:\n", ""), NOTES));
  assert.deepEqual(problems(noProofField), ["no way to tell it worked"], "a template without the proof field is caught");
  const vague = beforeAndAfter(fill(t, { ...NOTES, proof: "people like it", month: "the app is popular" }));
  assert.deepEqual(problems(vague), ["no visible saved note after", "no way to tell it worked"], "a vague outcome is caught");
  const noBefore = beforeAndAfter(fill(t, { ...NOTES, before: "they use a notebook" }));
  assert.deepEqual(problems(noBefore), ["no forgotten item before"], "a before with no forgotten item is caught");
});
