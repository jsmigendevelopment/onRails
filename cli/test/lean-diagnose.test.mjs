// Tests for #2683: diagnose keeps the red check requirement inline with a short trigger, and loads the ordered
// reproduction ladder from references/reproduce.md only for a symptom without a failing command. Both installed
// mirrors must resolve the reference, both paths keep their required steps, and the entry file keeps no inline copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIRRORS = [".agents/skills/diagnose", ".claude/skills/diagnose"];
const read = (path) => readFileSync(join(ROOT, path), "utf8");
// The entry file's UTF-8 bytes on aimain before #2683, on both mirrors.
const BYTES_BEFORE = 5654;

// The six rungs, in order: the ordered fallbacks the ladder must keep.
const RUNGS = [
  "a failing test at the nearest seam",
  "a script: `curl` against the dev server",
  "a browser repro: the `qa` skill's Playwright setup",
  "a captured request or event (redacted)",
  "hand the check to `git bisect run`",
  "last resort: a script that tells the person what to click",
];

// Steps every path keeps, inline in the entry file: the red check, how tight it is, when it's done, and the stop rule.
const REQUIRED = [
  "1. **Get a red check.** One command you have already run, that goes red on the person's exact symptom.",
  "Make it **tight**: seconds, not minutes; the same result every run; it asserts the symptom, not \"didn't crash\"",
  "**Done when** you can show the command and its red output.",
  "No red check, no step 2.",
  "Never touch production to reproduce or fix it",
  "**Redact.** Before you show output, a log or a captured request",
];

/** The `| \`references/...\` | Load when |` rows of a skill's References table. */
function referenceRows(skill) {
  const table = skill.slice(skill.indexOf("\n## References"));
  assert.ok(table.length > 1, "the skill has a References table");
  return [...table.matchAll(/^\| `(references\/[^`]+)` \| ([^|]+) \|$/gm)].map(([, file, when]) => ({ file, when }));
}

/** Which reference files step 1 sends an agent to, for a symptom with or without a failing command already run. */
function step1Loads(skill, hasFailingCommand) {
  const step = skill.slice(skill.indexOf("1. **Get a red check.**"), skill.indexOf("2. **Confirm, then shrink.**"));
  const sentence = step.split(/(?<=[.?])\s+/).find((s) => /^No failing command yet\?/.test(s)) ?? "";
  const triggered = hasFailingCommand ? "" : step.slice(step.indexOf(sentence));
  return [...triggered.matchAll(/`(references\/[^`]+)`/g)].map(([, file]) => file);
}

test("AC-2683-1: WHEN diagnose is followed with a confirmed reproducer THEN no reference loads, and without a failing command only that path loads the full ladder", () => {
  for (const mirror of MIRRORS) {
    const skill = read(`${mirror}/SKILL.md`);
    const row = referenceRows(skill).find((r) => /Step 1\b/.test(r.when) && /no command yet goes red/.test(r.when));
    assert.ok(row, `${mirror}: a References row loads at step 1 when no command goes red`);
    const path = join(ROOT, mirror, row.file);
    assert.ok(existsSync(path), `${mirror}: ${row.file} resolves`);

    assert.deepEqual(step1Loads(skill, true), [], `${mirror}: a reproducer already run loads nothing`);
    assert.deepEqual(step1Loads(skill, false), [row.file], `${mirror}: a symptom without a failing command loads the ladder`);
    assert.ok(skill.includes("Already have one, such as a failing test? Rerun it and see it red."), `${mirror}: reproducer path inline`);

    const ladder = readFileSync(path, "utf8");
    let at = -1;
    for (const rung of RUNGS) {
      const next = ladder.indexOf(rung);
      assert.ok(next > at, `${mirror}: the ladder keeps "${rung}" in order`);
      at = next;
    }
    assert.ok(ladder.includes("never on production"), `${mirror}: the ladder keeps the production restriction`);
    assert.ok(ladder.includes("`<REDACTED>`"), `${mirror}: the ladder keeps redaction`);
  }
});

test("AC-2683-1: WHEN either path is followed THEN the entry file keeps every required step, holds no second copy of the ladder and is smaller", () => {
  const [master, copy] = MIRRORS.map((m) => read(`${m}/SKILL.md`));
  assert.equal(copy, master, "the mirrors are in sync");
  assert.equal(read(`${MIRRORS[1]}/references/reproduce.md`), read(`${MIRRORS[0]}/references/reproduce.md`));
  for (const mirror of MIRRORS) {
    const skill = read(`${mirror}/SKILL.md`);
    for (const kept of REQUIRED) assert.ok(skill.includes(kept), `${mirror}: keeps ${kept}`);
    for (const moved of RUNGS.slice(1)) assert.ok(!skill.includes(moved), `${mirror}: "${moved}" lives only in the reference`);
    for (const { file } of referenceRows(skill)) {
      assert.ok(existsSync(join(ROOT, mirror, file)), `${mirror}: indexed ${file} resolves`);
      assert.equal(dirname(file), "references");
    }
    const bytes = statSync(join(ROOT, mirror, "SKILL.md")).size;
    assert.ok(bytes < BYTES_BEFORE, `${mirror}: entry file ${bytes} B < ${BYTES_BEFORE} B`);
  }
});
