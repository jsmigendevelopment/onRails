// #1726: a reviewer never runs the full checks again on a head the gate already ran. The rule is appended to the end of
// `pr-review` step 1's own line, so no line moves: pr-review-checks-line.test.mjs pins "Briefed to run them yourself?" at
// line 23. The synced copies and the bundle match.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MASTER = ".agents/skills/pr-review/SKILL.md";
const lines = () => readFileSync(join(ROOT, MASTER), "utf8").split("\n");

// The issue's sentence, word for word.
const RULE =
  "**Never run the full checks to review.** The gate's pass on this head is the result: read its `Checks:` comment. " +
  "Run only the tests a finding needs, by file, and name each one in the verdict.";
// Step 1's own line as it stood on main before #1726.
const STEP_1 =
  "1. **Every `auto` acceptance check has a test whose title carries its ID.** Search the diff for each `AC-<issue>-<n>`. " +
  "A missing ID, or a test that doesn't prove its check, is a must fix. Each test would fail without the change. " +
  "The local checks passed on the head commit (`coordinate`, step 6.1). Workflow results don't count.";
// The "Briefed to run them yourself?" bullet as it stood on main before #1726: the reviewer who is the gate.
const BRIEFED =
  "   - **Briefed to run them yourself?** Follow `coordinate` step 6.1 from its first check, 6.1.1: the local gate only runs the loop's own branches. " +
  "Time each command, as 6.1.3 says. Run `mark-check.mjs` without `--record`: you commit nothing, so a record file in your checkout never reaches main. " +
  "Instead, end the comment that carries the `Checks:` line with the output of this command, pasted as printed (never type the JSON by hand). " +
  "Harvest accepts either a separate `Checks:` comment (its first line `Checks: pass|fail @ <sha>`) or the one verdict comment " +
  "(below, with that line at the start of its own line). It then finds the head's `check` record, and the merge step doesn't run the checks again (#417):";

test("AC-1726-1: WHEN `pr-review` step 1 is read THEN it says the reviewer never runs the full checks to review, reads the gate's `Checks:` comment, and runs only the tests a finding needs, by file", () => {
  const at = lines().findIndex((l) => l.startsWith("1. **Every `auto`"));
  assert.equal(at, 18, "step 1 stays line 19");
  assert.equal(lines()[at], `${STEP_1} ${RULE}`, "the rule ends step 1's own line, and the rest of that line is unchanged");
});

test("AC-1726-2: WHEN `pr-review` step 1 is read THEN the \"Briefed to run them yourself?\" bullet is unchanged, still on line 23, and comes after the new sentence", () => {
  const all = lines();
  assert.equal(all[22], BRIEFED, "line 23 is the bullet, word for word");
  const rule = all.findIndex((l) => l.includes(RULE));
  assert.ok(rule >= 0 && rule < 22, "the new sentence comes before the bullet");
});

test("AC-1726-3: WHEN the skills are synced and the bundle is checked THEN every copy matches", () => {
  const bytes = readFileSync(join(ROOT, MASTER));
  assert.ok(bytes.toString("utf8").includes(RULE), `${MASTER} holds the change`);
  const copy = MASTER.replace(".agents/", ".claude/");
  for (const path of [copy, `plugin/cli/kit/files/core/${MASTER}`, `plugin/cli/kit/files/core/${copy}`]) {
    assert.ok(readFileSync(join(ROOT, path)).equals(bytes), path);
  }
  const manifest = JSON.stringify(JSON.parse(readFileSync(join(ROOT, "plugin/cli/kit/manifest.json"), "utf8")));
  assert.ok(manifest.includes(`"${MASTER}":"${createHash("sha256").update(bytes).digest("hex")}"`), "the bundle's manifest");
  for (const script of ["scripts/sync-skills.mjs", "cli/scripts/bundle.mjs"]) {
    const r = spawnSync(process.execPath, [join(ROOT, script), "--check"], { cwd: ROOT, encoding: "utf8", env: safeEnv() });
    assert.equal(r.status, 0, `${script}: ${r.stdout}${r.stderr}`);
  }
});
