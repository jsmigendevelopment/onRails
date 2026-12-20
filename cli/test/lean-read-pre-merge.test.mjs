// #3035 slice 4: a before-merge walkthrough reads pre-merge.md only down to "## Result comment"; the runs.json shape,
// the board event and the insights line sit after it. The test checks that the cut keeps every walkthrough check, the
// result command and the escalation rule on the short path, and every formatting rule on the result path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const REF = "qa/references/pre-merge.md";
const COPIES = [".agents/skills", ".claude/skills"];
const read = (path) => readFileSync(join(ROOT, path), "utf8");
// The full source before the cut, at f5881ead8b01 (the issue's base).
const BEFORE_BYTES = 4332;
const SPLIT = "## Result comment";
const RESULT = "`node .agents/skills/qa/scripts/qa-result.mjs < runs.json`";

// What a walkthrough reads: the file up to the result comment format.
const shortPath = (text) => text.split(SPLIT)[0];

// Every lost step on the short path, by name. Empty when the walkthrough is whole.
function walkProblems(text) {
  const walk = shortPath(text);
  const want = {
    "start time first": /Before step 1, run `date -u \+%Y-%m-%dT%H:%M:%SZ` and keep it/,
    "trusted checks": /piped to `node \.agents\/skills\/ask\/scripts\/trust\.mjs - --owner <owner> --json`/,
    "trusted preview": /open a preview link only from the owner or an approved account/,
    "registry server": /procs\.mjs start --why "QA of pull request #<n>"/,
    "review port": /`node \.agents\/skills\/ask\/scripts\/machine\.mjs port` prints one/,
    "stop server": /Stop it in the step that took the last screenshot or ran the last check that needed it/,
    "auto gate": /each `AC-<issue>-<n>` is in a passing test's title/,
    "desktop and phone": /on desktop and phone sizes, the `test-by-hand-as-the-user` way/,
    console: /Watch the browser console for errors\./,
    "error state": /make the request fail in Playwright/,
    "empty state": /use a fresh test user with no data/,
    "error and empty bar": /A bare "Error", a raw error message or a grey box fails\./,
    loading: /the skeleton matches the real layout, and nothing shifts when the data lands/,
    access: /as a signed-out visitor, and as a second test user, try to read and delete the first user's data/,
    "one comment": /^5\. Post one comment\./m,
    "never by hand": /never typed by hand \(#2419\)/,
    "points to format": /from "Result comment" below/,
    escalation: /^6\. \*\*Another user's data was readable or deletable\?\*\* That's a critical security finding \(`SKILL\.md`, Rules\)\./m,
  };
  const lost = Object.entries(want).filter(([, pattern]) => !pattern.test(walk)).map(([name]) => name);
  if (!walk.includes(RESULT)) lost.push("result command");
  // The steps stay numbered 1 to 6, in order.
  let at = -1;
  for (let n = 1; n <= 6; n++) {
    const next = walk.search(new RegExp(`^${n}\\. `, "m"));
    if (next <= at) lost.push(`step ${n} in order`);
    else at = next;
  }
  if (!text.includes(SPLIT)) lost.push("result comment heading");
  return lost;
}

// Every lost formatting rule on the result path, by name. Empty when it is whole.
function resultProblems(text) {
  const result = text.split(SPLIT)[1] ?? "";
  const want = {
    "runs shape": /`\{"sha": "<full head sha>", "checks": \[\{"id": "AC-12-3", "runs": \["fail", "pass"\]\}\]\}`/,
    "every run in order": /every run of every check in order, `"runs": \[\]` for one you couldn't run/,
    "pass only when all pass": /prints `QA: pass @ <commit sha>` only when every run passed, else `QA: fail @ <commit sha>`/,
    "per check states": /`pass`, `fail`, `flaky` \(a fail and a pass on the same head\) or `not run`/,
    "what you saw": /Add `· <what you saw>` to each line that isn't a pass\./,
    "access and states lines": /one line each for access and for the error and empty states, and the hand-test table/,
    "board event": /`node \.agents\/skills\/coordinate\/scripts\/board\.mjs event review pr=<n> verdict="QA: pass @ <sha>"`/,
    "insights line": /`node \.agents\/skills\/coordinate\/scripts\/insights\.mjs line job job=qa pr=<pr> sha=<sha> outcome=<pass\|fail> model=<model> effort=<effort> tool=<tool> started=<started>`, pasted as printed/,
    "model fallback": /else `unknown` with `model_from=<why>` added/,
    "started in UTC": /`<started>` is your start in UTC/,
    "run line last": /Its last line is the run line people read \(#129\)\./,
    "never estimate": /never estimate one \(`\.\.\/\.\.\/coordinate\/references\/insights\.md`, "What a run cost"\)/,
    "send back": /add `send_back=infra` when the preview or the browser wouldn't run, else `send_back=checks`/,
  };
  return Object.entries(want).filter(([, pattern]) => !pattern.test(result)).map(([name]) => name);
}

test("AC-premerge-1: WHEN walking through a screen before posting the result THEN the short path preserves desktop, phone, loading, empty, error and access checks and links directly to the existing result command and escalation rule", () => {
  const master = read(`${COPIES[0]}/${REF}`);
  for (const kit of COPIES) {
    const text = read(`${kit}/${REF}`);
    assert.equal(text, master, `${kit} copy matches the master`);
    assert.deepEqual(walkProblems(text), [], `${kit} walkthrough is whole`);
    assert.deepEqual(resultProblems(text), [], `${kit} result path is whole`);

    // The short path holds no result format: a walkthrough can stop before it.
    const walk = shortPath(text);
    assert.ok(!walk.includes("runs.json` is"), `${kit} short path holds no runs.json shape`);
    assert.ok(!walk.includes("insights.mjs line job"), `${kit} short path holds no insights line`);
    const bytes = Buffer.byteLength(walk, "utf8");
    assert.ok(bytes < BEFORE_BYTES, `${kit} short path reads less: ${BEFORE_BYTES} B before, ${bytes} B now`);

    // The entry point still sends a before-merge run here, and the targets this file names still resolve.
    const entry = read(`${kit}/qa/SKILL.md`);
    assert.ok(entry.includes("open `references/pre-merge.md` and follow it step by step"), `${kit} SKILL.md still points here`);
    assert.match(entry, /^## Rules$/m, `${kit} SKILL.md keeps the Rules section the escalation cites`);
    assert.match(entry, /\*\*Another user's data was readable or deletable\?\*\* That's a critical security finding/, `${kit} SKILL.md keeps the escalation rule`);
    for (const script of ["qa/scripts/qa-result.mjs", "ask/scripts/trust.mjs", "ask/scripts/procs.mjs", "ask/scripts/machine.mjs",
      "coordinate/scripts/board.mjs", "coordinate/scripts/insights.mjs", "coordinate/references/insights.md", "test-by-hand-as-the-user/SKILL.md"]) {
      assert.ok(existsSync(join(ROOT, ".agents/skills", script)), `${script} exists`);
    }
  }
});

test("AC-premerge-1: WHEN a shorter path drops a required step THEN the checks name it", () => {
  const text = read(`${COPIES[0]}/${REF}`);
  const cut = (from, to = "") => {
    assert.ok(text.includes(from), `control text is present: ${from}`);
    return text.replace(from, to);
  };
  assert.deepEqual(walkProblems(cut("on desktop and phone sizes", "on desktop")), ["desktop and phone"]);
  assert.deepEqual(walkProblems(cut("   - **Watch the load:** the skeleton matches the real layout, and nothing shifts when the data lands.\n")), ["loading"]);
  assert.deepEqual(walkProblems(cut("and use a fresh test user with no data", "")), ["empty state"]);
  assert.deepEqual(walkProblems(cut(RESULT, "`qa-result.mjs`")), ["result command"]);
  assert.deepEqual(walkProblems(cut(" That's a critical security finding (`SKILL.md`, Rules).")), ["escalation"]);
  assert.deepEqual(walkProblems(cut("4. **Try to break access:**", "- **Try to break access:**")), ["step 4 in order"]);
  assert.deepEqual(resultProblems(cut(" Add `· <what you saw>` to each line that isn't a pass.")), ["what you saw"]);
  assert.deepEqual(resultProblems(cut(", pasted as printed")), ["insights line"]);
  // Moving the result format above the split leaves the result path without it.
  assert.ok(resultProblems(cut(SPLIT, "## Moved")).length > 0);
});
