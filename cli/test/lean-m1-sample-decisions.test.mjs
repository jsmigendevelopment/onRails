// Tests for scripts/lean/sample-decisions.mjs (#3102 slice 5): decision-file citation evidence combined across saved
// decision-citations.mjs results from separate checkouts. Synthetic records only, counted by decision-citations.mjs
// itself so the sample format can't drift.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { combineDecisions, RULE } from "../../scripts/lean/sample-decisions.mjs";
import { countCitations } from "../../scripts/lean/decision-citations.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/sample-decisions.mjs", import.meta.url));

// Synthetic ids that no real decision has; cites are built at run time so decision-ids.test.mjs doesn't read them.
const cite = (id) => `decision ${id}`;
const pr = (window, id, body) => ({ window, changed: [`docs/decisions/${id}.md`, "README.md"], body });

// Checkout A: two of two changes cite their decision file. Checkout B: one of four does.
const CHECKOUT_A = countCitations({
  records: [pr("before", "9101-1", `Adds ${cite("9101-1")}.`), pr("before", "9102-1", `Per ${cite("9102-1")}.`), { changed: ["x.mjs"], body: "" }],
});
const CHECKOUT_B = countCitations({
  records: [
    pr("after", "9201-1", `Adds ${cite("9201-1")}.`),
    pr("after", "9202-1", `See ${cite("9201-1")} and docs/decisions/.`),
    pr("after", "9203-1", "No cite."),
    pr("after", "9204-1", `Per ${cite("12")}.`),
  ],
});
// Checkout C: its records don't hold the PR bodies, so every citation is unknown.
const UNKNOWN = countCitations({ records: [pr("after", "9301-1", null), { changed: ["docs/decisions/9302-1.md"], body: null }] });

function run(...samples) {
  const dir = tmp("onrails-lean-sample-decisions-");
  const files = samples.map((s, i) => {
    const file = join(dir, `s${i}.json`);
    writeFileSync(file, typeof s === "string" ? s : JSON.stringify(s));
    return file;
  });
  return spawnSync(process.execPath, [SCRIPT, ...files], { encoding: "utf8", env: safeEnv() });
}

test("AC-12-5: two of two and one of four citing changes combine to 3 of 6; an unknown checkout stays out of observed totals", () => {
  const expected = {
    rule: RULE,
    checkouts: 3,
    measuredCheckouts: 2,
    eligible: 6,
    matching: 3,
    missing: 3,
    unknown: 2,
    measured: 6,
    rate: 0.5,
    status: "measured",
    windows: {
      before: { eligible: 2, matching: 2, missing: 0, unknown: 0, measured: 2, rate: 1, status: "measured" },
      after: { eligible: 4, matching: 1, missing: 3, unknown: 0, measured: 4, rate: 0.25, status: "measured" },
    },
  };
  assert.deepEqual(combineDecisions([CHECKOUT_A, CHECKOUT_B, UNKNOWN]), expected);
  const out = run(CHECKOUT_A, CHECKOUT_B, UNKNOWN);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), expected);
  assert.doesNotMatch(out.stdout, /9[123]0\d|docs\/decisions|README|s\d\.json/);
  // Without the unknown checkout the observed totals are the same: it contributed nothing but its unknown count.
  const twoOnly = combineDecisions([CHECKOUT_A, CHECKOUT_B]);
  assert.deepEqual({ ...twoOnly, checkouts: 3, unknown: 2 }, { ...expected, measuredCheckouts: 2 });
});

test("AC-12-5 contrast: only unknown or decision-free checkouts are unmeasured and exit 1, never success", () => {
  const none = countCitations({ records: [{ changed: ["x.mjs"], body: "Closes #1" }] });
  const empty = countCitations({ records: [] });
  const expected = {
    rule: RULE,
    checkouts: 3,
    measuredCheckouts: 0,
    eligible: 0,
    matching: 0,
    missing: 0,
    unknown: 2,
    measured: 0,
    rate: null,
    status: "unmeasured",
    windows: { before: "unmeasured", after: "unmeasured" },
  };
  assert.deepEqual(combineDecisions([UNKNOWN, none, empty]), expected);
  const out = run(UNKNOWN, none, empty);
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), expected);
});

test("no samples, a missing file or a malformed sample is refused with exit 2 and no file text", () => {
  assert.throws(() => combineDecisions([]), /no samples given/);
  const noArgs = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() });
  assert.equal(noArgs.status, 2);
  assert.match(noArgs.stderr, /^usage: sample-decisions\.mjs/);
  const missing = spawnSync(process.execPath, [SCRIPT, "/nonexistent/secret-project/a.json"], { encoding: "utf8", env: safeEnv() });
  assert.equal(missing.status, 2);
  assert.equal(missing.stderr, "sample-decisions: input file not found\n");
  const notJson = run(CHECKOUT_A, "private-project notes");
  assert.equal(notJson.status, 2);
  assert.equal(notJson.stdout, "");
  assert.equal(notJson.stderr, "sample-decisions: sample 2: not valid JSON\n");
  const badCount = run({ ...CHECKOUT_A, matching: "private-project" });
  assert.equal(badCount.status, 2);
  assert.equal(badCount.stderr, "sample-decisions: sample 1.matching: expected a count\n");
  const badWindow = run({ ...CHECKOUT_A, windows: { before: { eligible: -1 }, after: "unmeasured" } });
  assert.equal(badWindow.status, 2);
  assert.match(badWindow.stderr, /^sample-decisions: sample 1\.windows\.before\.eligible: expected a count/);
});
