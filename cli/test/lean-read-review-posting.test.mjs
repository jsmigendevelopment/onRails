// #3035 slice 3: a clean verdict reads review-posting.md only down to the end of the posting check; the findings format
// and its worked example sit after it. The test checks that the cut keeps every instruction and destination on each path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const REF = "pr-review/references/review-posting.md";
const COPIES = [".agents/skills", ".claude/skills"];
const read = (path) => readFileSync(join(ROOT, path), "utf8");
// The full source before the cut, at f5881ead8b01 (the issue's base).
const BEFORE_BYTES = 4545;
const SPLIT = "## Findings path";
const CHECK = "node .agents/skills/pr-review/scripts/check-review.mjs --sha <full head sha> --pr <n> < verdict.md";
// The findings keys, in the order the format lists them.
const KEYS = ["`number`", "`kind`", "`location`", "`expected`", "`actual`", "`evidence`", "`category`", "`issue`", "`id`"];

// What a clean reviewer reads: the file up to the findings path.
const cleanPath = (text) => text.split(SPLIT)[0];

// Every lost step on the clean path, by name. Empty when the clean path is whole.
function cleanProblems(text) {
  const clean = cleanPath(text);
  const want = {
    "stop line": /No findings: stop after the posting check\./,
    "names the head": /`Code review: approve @ <full head sha>`/,
    "plain Markdown": /Reviews are plain Markdown with no raw HTML/,
    "column 0": /Start every code fence at column 0/,
    "one findings block": /exactly one top-level fenced block with the info string `findings`/,
    "empty findings": /`\[\]` for an approval with no findings/,
    acs: /\*\*`acs`\*\*, one entry per acceptance check/,
    rulings: /\*\*`rulings`\*\*, from round 2/,
    "acs pass": /Every `acs` entry is a `pass` at that head/,
    "zero counts": /`must` and `nice` 0/,
    "whole post": /Save the whole draft, footer included, to `verdict\.md`/,
    "diff option": /Always add `--diff <file>`/,
    "prior option": /From round 2 also add `--prior <comments\.json> --owner <owner login>`/,
    "post on pass": /Post the draft only after the check exits 0\./,
  };
  const lost = Object.entries(want).filter(([, pattern]) => !pattern.test(clean)).map(([name]) => name);
  if (!clean.includes(CHECK)) lost.push("check command");
  if (!text.includes(SPLIT)) lost.push("findings path heading");
  return lost;
}

// Every lost field or ordering rule on the findings path, by name. Empty when it is whole.
function findingsProblems(text) {
  const findings = text.split(SPLIT)[1] ?? "";
  const lost = [];
  const block = findings.split("````md")[0];
  let at = -1;
  for (const key of KEYS) {
    const next = block.indexOf(key, at + 1);
    if (next <= at) lost.push(`key ${key} in order`);
    else at = next;
  }
  const want = {
    "no other keys": /has these keys and no others/,
    "strictly increasing": /a positive integer, strictly increasing/,
    kinds: /`kind`: `must fix`, `nice to have` or `mandatory stop`/,
    "category on must fix": /`category`: on a `must fix` only, one of the five codes in `SKILL\.md`'s normal-lane merge rule/,
    "issue on nice": /`issue`: on a `nice to have` only, a positive integer, linked in the prose/,
    "id kept": /kept in every later round/,
    counts: /The footer's `must` counts every `must fix` and `mandatory stop`; `nice` counts the rest\./,
    "blocks first": /The `acs` and `rulings` blocks above still go before `findings`\./,
    example: /^````md\nCode review: request changes @ [0-9a-f]{40}$/m,
  };
  for (const [name, pattern] of Object.entries(want)) if (!pattern.test(findings)) lost.push(name);
  const example = findings.split("````md")[1] ?? "";
  const acs = example.indexOf("```acs");
  const list = example.indexOf("```findings");
  if (acs < 0 || list < 0 || acs > list) lost.push("example puts acs before findings");
  return lost;
}

test("AC-reviewposting-1: WHEN preparing a review without findings THEN the clean path still checks the entire post and identifies the head while the findings path retains every required field and ordering rule", () => {
  const master = read(`${COPIES[0]}/${REF}`);
  for (const kit of COPIES) {
    const text = read(`${kit}/${REF}`);
    assert.equal(text, master, `${kit} copy matches the master`);
    assert.deepEqual(cleanProblems(text), [], `${kit} clean path is whole`);
    assert.deepEqual(findingsProblems(text), [], `${kit} findings path is whole`);

    // The clean path holds no findings format or example: a clean reviewer can stop before them.
    const clean = cleanPath(text);
    assert.ok(!clean.includes("````md"), `${kit} clean path holds no findings example`);
    assert.ok(!clean.includes("strictly increasing"), `${kit} clean path holds no findings key list`);
    const bytes = Buffer.byteLength(clean, "utf8");
    assert.ok(bytes < BEFORE_BYTES, `${kit} clean path reads less: ${BEFORE_BYTES} B before, ${bytes} B now`);

    // The entry point still sends a verdict here, and the links this file names still resolve.
    const entry = read(`${kit}/pr-review/SKILL.md`);
    assert.ok(entry.includes("read `references/review-posting.md`"), `${kit} SKILL.md still points here`);
    assert.match(entry, /^\*\*Normal-lane merge rule\.\*\*/m, `${kit} SKILL.md keeps the merge rule this file cites`);
    assert.ok(read(".agents/skills/pr-review/scripts/check-review.mjs").length > 0, "the posting check script exists");
  }
});

test("AC-reviewposting-1: WHEN a shorter path drops a required step THEN the checks name it", () => {
  const text = read(`${COPIES[0]}/${REF}`);
  const cut = (from, to = "") => {
    assert.ok(text.includes(from), `control text is present: ${from}`);
    return text.replace(from, to);
  };
  assert.deepEqual(cleanProblems(cut(", footer included,", ",")), ["whole post"]);
  assert.deepEqual(cleanProblems(cut("`Code review: approve @ <full head sha>`", "`Code review: approve`")), ["names the head"]);
  assert.deepEqual(cleanProblems(cut(CHECK, "node check-review.mjs < verdict.md")), ["check command"]);
  assert.deepEqual(cleanProblems(cut(" Post the draft only after the check exits 0.")), ["post on pass"]);
  assert.deepEqual(findingsProblems(cut("- `id`: ")), ["key `id` in order"]);
  assert.deepEqual(findingsProblems(cut("a positive integer, strictly increasing", "a positive integer")), ["strictly increasing"]);
  assert.deepEqual(findingsProblems(cut(" The `acs` and `rulings` blocks above still go before `findings`.")), ["blocks first"]);
  // Moving the findings format above the split leaves the findings path without it.
  assert.ok(findingsProblems(cut(SPLIT, "## Moved")).length > 0);
});
