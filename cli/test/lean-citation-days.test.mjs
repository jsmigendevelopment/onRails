// #2968 slice 1: scripts/lean/citation-days.mjs assigns rule 4 citation evidence to the day of its merge around a cut.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { citationDays } from "../../scripts/lean/citation-days.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/citation-days.mjs", import.meta.url));

// Synthetic ids that no real decision has. Cites are built at run time, so decision-ids.test.mjs's scan for
// cites of unknown decisions doesn't read these fixtures as the kit citing them.
const cite = (id) => `decision ${id}`;
const CUT = "2030-01-10T12:00:00Z";

// The example: one PR the day after the cut changes two decision files and names one; one PR the day before has no
// recorded body; one PR changes no decision file; one merge falls outside both days.
const EXAMPLE = {
  cut: CUT,
  records: [
    { merged: "2030-01-10T15:30:00Z", changed: ["docs/decisions/9101-1.md", "docs/decisions/9101-2.md"], body: `Adds ${cite("9101-1")}.\n\nCloses #9101` },
    { merged: "2030-01-09T20:00:00Z", changed: ["docs/decisions/9102-1.md"], body: null },
    { merged: "2030-01-10T13:00:00Z", changed: ["scripts/x.mjs"], body: "Closes #9103" },
    { merged: "2030-01-12T00:00:00Z", changed: ["docs/decisions/9104-1.md"], body: `Adds ${cite("9104-1")}.` },
  ],
};

function run(input, args = []) {
  const file = join(tmp("onrails-citation-days-"), "records.json");
  writeFileSync(file, typeof input === "string" ? input : JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...args, file], { encoding: "utf8" });
}

test("AC-191410-1: two changed decision files with one named give one matching and one missing on the day after the cut", () => {
  const result = citationDays(EXAMPLE);
  assert.deepEqual(result.windows, {
    before: { start: "2030-01-09T12:00:00.000Z", end: "2030-01-10T12:00:00.000Z" },
    after: { start: "2030-01-10T12:00:00.000Z", end: "2030-01-11T12:00:00.000Z" },
  });
  // The unrelated change is observed on its day but stays outside the denominator.
  assert.deepEqual(result.days.after, { merges: 2, skipped: 1, citations: { eligible: 1, matching: 1, missing: 1, unknown: 0 } });
  // A missing body stays unknown: never matching or missing.
  assert.deepEqual(result.days.before, { merges: 1, skipped: 0, citations: { eligible: 1, matching: 0, missing: 0, unknown: 1 } });
  assert.equal(result.outside, 1);

  const res = run(EXAMPLE);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /after: 2 merges, 1 changed no decision file; 1 eligible PRs: 1 matching, 1 missing, 0 unknown citations/);
  assert.match(res.stdout, /before: 1 merges, 0 changed no decision file; 1 eligible PRs: 0 matching, 0 missing, 1 unknown citations/);
  assert.match(res.stdout, /1 merges outside both days/);
});

test("AC-191410-1: an empty period is unmeasured, not a measured zero", () => {
  const result = citationDays({ cut: CUT, records: [EXAMPLE.records[0]] });
  assert.deepEqual(result.days.before, { merges: 0, skipped: 0, citations: "unmeasured" });
  // A day whose merges changed no decision file is unmeasured too: there is nothing to cite.
  const unrelated = citationDays({ cut: CUT, records: [EXAMPLE.records[2]] });
  assert.deepEqual(unrelated.days.after, { merges: 1, skipped: 1, citations: "unmeasured" });
  const res = run({ cut: CUT, records: [] });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /before: 0 merges, 0 changed no decision file; citations unmeasured/);
  assert.match(res.stdout, /after: 0 merges, 0 changed no decision file; citations unmeasured/);
});

test("AC-191410-1: an observation exactly at the cut belongs to the day from it; the day's edges are half-open", () => {
  const at = (merged) => ({ merged, changed: ["docs/decisions/9105-1.md"], body: `Adds ${cite("9105-1")}.` });
  const result = citationDays({
    cut: CUT,
    records: [at("2030-01-10T12:00:00Z"), at("2030-01-09T12:00:00Z"), at("2030-01-10T11:59:59.999Z"), at("2030-01-11T12:00:00Z")],
  });
  assert.deepEqual(result.days.after, { merges: 1, skipped: 0, citations: { eligible: 1, matching: 1, missing: 0, unknown: 0 } });
  assert.deepEqual(result.days.before, { merges: 2, skipped: 0, citations: { eligible: 2, matching: 2, missing: 0, unknown: 0 } });
  assert.equal(result.outside, 1);
});

test("the report holds counts only, never ids, paths or body text", () => {
  const res = run(EXAMPLE, ["--json"]);
  assert.equal(res.status, 0, res.stderr);
  for (const text of ["9101", "9102", "9104", "docs/decisions", "scripts/x", "Closes"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
});

test("bad input fails with exit 2 and names the field, not the value", () => {
  for (const [input, field] of [
    [{ records: [] }, /cut/],
    [{ cut: "2030-01-10 12:00", records: [] }, /cut/],
    [{ cut: CUT }, /records/],
    [{ cut: CUT, records: [{ changed: [], body: "secret-body" }] }, /records\[0\]\.merged/],
    [{ cut: CUT, records: [{ merged: "secret-time", changed: [] }] }, /records\[0\]\.merged/],
    [{ cut: CUT, records: [{ merged: CUT, changed: "secret-path" }] }, /records\[0\]\.changed/],
    [{ cut: CUT, records: [{ merged: CUT, window: "after", changed: [] }] }, /records\[0\]\.window/],
  ]) {
    const res = run(input);
    assert.equal(res.status, 2, JSON.stringify(input));
    assert.match(res.stderr, field);
    assert.ok(!/secret/.test(res.stderr), res.stderr);
  }
  assert.equal(run("{not json").status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" }).status, 2);
});
