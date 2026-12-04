// #1267: /new is the one front door for "I want something new or different". The person says what they want and the
// agent sorts it into a fix, a change or a feature, so the skill text never asks the person to choose the kind.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const repo = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const read = (path) => readFileSync(repo(path), "utf8");
const SKILL = ".agents/skills/new/SKILL.md";
const KIND = /\b(bugs?|fix(es)?|features?)\b/i;

/** Every question the skill tells the agent to say: a quoted sentence ending in "?". */
const spokenQuestions = (text) => [...text.matchAll(/"([^"\n]*\?)"/g)].map((m) => m[1]);

/** Lines that hand the kind back to the person: asking, letting or making them choose, pick, decide or label it. */
const asksToClass = (text) =>
  text.split("\n").filter((l) => /\b(ask|let|have|make)s? (the person|them|the user) (to )?(choose|pick|decide|label|class|sort)/i.test(l) && !/\bnever\b/i.test(l));

test("AC-1267-5: WHEN /new finishes THEN the person never had to choose bug, change or feature themselves", () => {
  const text = read(SKILL);
  const questions = spokenQuestions(text);
  assert.ok(questions.includes("What do you want to change or add?"), "the one open question is in the skill");
  assert.deepEqual(questions.filter((q) => KIND.test(q)), [], "no spoken question names a bug, a fix or a feature");
  assert.deepEqual(asksToClass(text), [], "no line hands the kind back to the person");
  assert.match(text, /\*\*You\*\* sort it into a fix, a change or a feature, never them\./);
});

test("AC-1267-5: WHEN a skill asks the person to class it THEN the check catches it", () => {
  assert.equal(spokenQuestions('Ask *"Is it a bug or a feature?"*').filter((q) => KIND.test(q)).length, 1);
  assert.equal(spokenQuestions('Ask *"Is this a fix, a change or something new?"*').filter((q) => KIND.test(q)).length, 1);
  assert.equal(asksToClass("Then ask the person to choose fix, change or feature.").length, 1);
  assert.equal(asksToClass("Never ask them to label it.").length, 0);
});

test("AC-1267-6: WHEN the skills are synced THEN /new is in the AGENTS.md command table and the plugin bundle", () => {
  const table = read("AGENTS.md").split("| The person types | When |")[1].split("\n\n")[0];
  assert.match(table, /^\| `\/new` \| .+ \|$/m, "a /new row in the command table");
  const master = read(SKILL);
  const sha = createHash("sha256").update(master).digest("hex");
  const { core } = JSON.parse(read("plugin/cli/kit/manifest.json"));
  for (const path of [SKILL, ".claude/skills/new/SKILL.md"]) {
    assert.equal(read(path), master, `${path} matches the master`);
    assert.equal(core[path], sha, `the plugin bundle's manifest carries ${path}`);
    assert.equal(read(`plugin/cli/kit/files/core/${path}`), master, `the plugin bundle ships ${path}`);
  }
});
