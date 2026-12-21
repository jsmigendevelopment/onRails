// #2968 slice 1: scripts/lean/citation-days.mjs assigns rule 4 citation evidence to the day of its merge around a cut.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { citationDays, cells } from "../../scripts/lean/citation-days.mjs";
import { resultEnforcement } from "../../scripts/lean/result-enforcement.mjs";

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

// #3661 slice 1: the Compliance cells. The day before: one PR changes three decision files and cites two of them. The
// day from the cut: one PR cites its one file, one has no recorded body. Fixtures, never real observations.
const CELLS = {
  cut: CUT,
  records: [
    {
      merged: "2030-01-09T15:00:00Z",
      changed: ["docs/decisions/9201-1.md", "docs/decisions/9201-2.md", "docs/decisions/9201-3.md"],
      body: `Adds ${cite("9201-1")} and ${cite("9201-2")}.`,
    },
    { merged: "2030-01-10T14:00:00Z", changed: ["docs/decisions/9202-1.md"], body: `Adds ${cite("9202-1")}.` },
    { merged: "2030-01-10T16:00:00Z", changed: ["docs/decisions/9203-1.md"], body: null },
  ],
};

/** A temporary Classification and Compliance table in docs/lean-core.md's layout, holding the two cells. */
const table = (before, after) => [
  "## Classification", "", "| Kind | Item | Verdict | Why | Source |", "|---|---|---|---|---|",
  "| rule | Record decisions when made | enforce | x | — |", "",
  "## Compliance", "", "| Kind | Item | Guard | Guard test | Measure | Before | After |", "|---|---|---|---|---|---|---|",
  `| rule | Record decisions when made | a guard | a test | a measure | ${before} | ${after} |`, "",
].join("\n");

test("AC-201156-1: two matching files and one missing, then one matching plus an unknown body, read 2 held, 1 broke and 1 held, 0 broke", () => {
  const result = citationDays(CELLS);
  // The existing JSON totals are unchanged: the partly cited PR counts one file missing, not three matching.
  assert.deepEqual(result.days.before, { merges: 1, skipped: 0, citations: { eligible: 1, matching: 2, missing: 1, unknown: 0 } });
  assert.deepEqual(result.days.after, { merges: 2, skipped: 0, citations: { eligible: 2, matching: 1, missing: 0, unknown: 1 } });
  assert.deepEqual(cells(result), { item: "Record decisions when made", before: "2 held, 1 broke", after: "1 held, 0 broke", unknown: { before: 0, after: 1 } });

  const res = run(CELLS, ["--cells"]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, "Record decisions when made | 2 held, 1 broke | 1 held, 0 broke\nunknown citations, not in the cells: before 0, after 1\n");
  const json = run(CELLS, ["--json"]);
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).days, result.days);

  // Both cells read as observed periods to the M1 enforcement count.
  const r = resultEnforcement(table(cells(result).before, cells(result).after));
  assert.deepEqual(r.items[0], { kind: "rule", item: "Record decisions when made", complete: true, gaps: [] });
});

test("AC-201156-1: a day with only unknown bodies, or no eligible merge, stays pending", () => {
  const result = citationDays({ cut: CUT, records: [CELLS.records[2]] });
  assert.deepEqual(cells(result), { item: "Record decisions when made", before: "pending", after: "pending", unknown: { before: 0, after: 1 } });
  const res = run({ cut: CUT, records: [CELLS.records[2]] }, ["--cells"]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, "Record decisions when made | pending | pending\nunknown citations, not in the cells: before 0, after 1\n");
  // A pending cell is no observation to the M1 enforcement count.
  assert.deepEqual(resultEnforcement(table("pending", "pending")).items[0].gaps, ["noBefore", "noAfter"]);
});

test("--cells prints counts and the item name only, and takes one input file", () => {
  const res = run(CELLS, ["--cells"]);
  for (const text of ["9201", "9202", "9203", "docs/decisions", "Adds"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--cells"], { encoding: "utf8" }).status, 2);
});
