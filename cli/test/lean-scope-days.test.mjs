// Tests for scripts/lean/scope-days.mjs (#2968 slice 2): rule 6's declared modules against shipped paths, credited to
// the merge day around a cut. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { cells, scopeDays } from "../../scripts/lean/scope-days.mjs";
import { resultEnforcement } from "../../scripts/lean/result-enforcement.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/scope-days.mjs", import.meta.url));
const CUT = "2026-12-10T12:00:00Z";
const OBSERVED = { start: "2026-12-09T00:00:00Z", end: "2026-12-12T00:00:00Z" };

/** The AC-191410-2 example. The out-of-scope merge lands exactly at the cut; the day before is observed but empty. */
const OUT = { merged: CUT, modules: "src/cart", files: ["src/cart/item.ts", "src/secretname/a.ts", "src/secretname/b.ts"] };
const UNDECLARED = { merged: "2026-12-10T18:00:00Z", modules: null, files: ["src/secretname/c.ts"] };
const EXAMPLE = { cut: CUT, observed: OBSERVED, changes: [OUT, UNDECLARED] };

const run = (input, ...args) => {
  const dir = tmp("onrails-lean-scope-days-");
  put(dir, "input.json", JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...args, join(dir, "input.json")], { encoding: "utf8", env: safeEnv() });
};

test("AC-191410-2: one out-of-scope change with two outside files and one unknown, on the day from the cut, no filenames", () => {
  const r = scopeDays(EXAMPLE);
  assert.deepEqual(r.windows.after, { changes: 2, in: 0, out: 1, unknown: 1, outsideFiles: 2, inRate: 0 });

  const text = run(EXAMPLE);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "cut 2026-12-10T12:00:00.000Z: before [2026-12-09T12:00:00.000Z, 2026-12-10T12:00:00.000Z), after [2026-12-10T12:00:00.000Z, 2026-12-11T12:00:00.000Z)",
    "before: 0 changes, 0 in scope, 0 out of scope (0 files), 0 unknown; no known changes",
    "after: 2 changes, 0 in scope, 1 out of scope (2 files), 1 unknown; 0% in scope",
    "outside both days: 0 changes (not counted)",
    "difference (after - before): in-scope rate not comparable (a day is unmeasured or has no known changes)",
    "",
  ].join("\n"));

  const json = run(EXAMPLE, "--json");
  assert.equal(json.status, 0, json.stderr);
  for (const out of [text.stdout, json.stdout]) assert.doesNotMatch(out, /secretname|cart|\.ts/);
  assert.deepEqual(JSON.parse(json.stdout).windows.after, r.windows.after);
});

test("an observation exactly at the cut counts after it; one a millisecond earlier counts before; the day's end is outside", () => {
  const change = (merged) => ({ merged, modules: "src/cart", files: ["src/cart/item.ts"] });
  const r = scopeDays({
    cut: CUT,
    observed: OBSERVED,
    changes: [change("2026-12-10T11:59:59.999Z"), change(CUT), change("2026-12-09T12:00:00Z"), change("2026-12-11T12:00:00Z")],
  });
  assert.equal(r.windows.before.changes, 2, "the cut minus 1 ms and the start of the day before");
  assert.equal(r.windows.after.changes, 1, "only the merge at the cut");
  assert.equal(r.outsideDays, 1, "cut + 24h starts the next day");
  assert.equal(r.difference.inRate, 0);
});

test("an empty observed period is a measured zero, not success: it has no in-scope rate", () => {
  const r = scopeDays({ cut: CUT, observed: OBSERVED, changes: [] });
  for (const day of ["before", "after"]) {
    assert.deepEqual(r.windows[day], { changes: 0, in: 0, out: 0, unknown: 0, outsideFiles: 0, inRate: null });
  }
  assert.equal(r.difference.inRate, null);
});

test("a day the observations don't cover is unmeasured, never zero, even with merges supplied for it", () => {
  const onlyAfter = { start: CUT, end: "2026-12-11T12:00:00Z" };
  const early = { merged: "2026-12-10T08:00:00Z", modules: "src/cart", files: ["src/cart/item.ts"] };
  const r = scopeDays({ cut: CUT, observed: onlyAfter, changes: [early, OUT] });
  assert.deepEqual(r.windows.before, { unmeasured: true });
  assert.equal(r.windows.after.out, 1);
  assert.equal(r.difference.inRate, null);

  const none = scopeDays({ cut: CUT, changes: [OUT] });
  assert.deepEqual(none.windows, { before: { unmeasured: true }, after: { unmeasured: true } });

  const cli = run({ cut: CUT, changes: [] });
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /^before: unmeasured/m);
  assert.match(cli.stdout, /^after: unmeasured/m);
});

test("bad input exits 2 naming the field, never its value", () => {
  for (const [input, reason] of [
    [{ cut: "yesterday", observed: OBSERVED, changes: [] }, /cut: expected an ISO UTC time/],
    [{ cut: CUT, observed: OBSERVED }, /changes: expected a list/],
    [{ cut: CUT, observed: OBSERVED, changes: [{ merged: "soon-secretname", modules: null, files: null }] }, /changes\[0\]\.merged/],
    [{ cut: CUT, observed: OBSERVED, changes: [{ merged: CUT, modules: 7, files: [] }] }, /changes\[0\]\.modules/],
    [{ cut: CUT, observed: { start: CUT }, changes: [] }, /observed\.end/],
  ]) {
    const r = run(input);
    assert.equal(r.status, 2);
    assert.match(r.stderr, reason);
    assert.doesNotMatch(r.stderr, /secretname|yesterday/);
  }
  const usage = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /usage: scope-days\.mjs/);
});

// #3661 slice 2: the Compliance cells. The day before is observed whole: one change in scope, one with two paths outside
// its modules. The day from the cut is observed only until 18:00, so it stays pending. Fixtures, never real observations.
const PARTLY = { start: "2026-12-09T12:00:00Z", end: "2026-12-10T18:00:00Z" };
const FULLY = { start: "2026-12-09T12:00:00Z", end: "2026-12-11T12:00:00Z" };
const IN = { merged: "2026-12-09T15:00:00Z", modules: "src/cart", files: ["src/cart/a.ts"] };
const TWO_OUT = { merged: "2026-12-10T09:00:00Z", modules: "src/cart", files: ["src/cart/b.ts", "src/secretname/a.ts", "src/secretname/b.ts"] };
const IN_AFTER = { merged: "2026-12-10T13:00:00Z", modules: ["src/cart"], files: ["src/cart/c.ts"] };
const CELLS = { cut: CUT, observed: PARTLY, changes: [IN, TWO_OUT, IN_AFTER] };

/** A temporary Classification and Compliance table in docs/lean-core.md's layout, holding the two cells. */
const table = (before, after) => [
  "## Classification", "", "| Kind | Item | Verdict | Why | Source |", "|---|---|---|---|---|",
  "| rule | Stay inside the fence | enforce | x | — |", "",
  "## Compliance", "", "| Kind | Item | Guard | Guard test | Measure | Before | After |", "|---|---|---|---|---|---|---|",
  `| rule | Stay inside the fence | a guard | a test | a measure | ${before} | ${after} |`, "",
].join("\n");

test("AC-201156-2: one change in scope and one with two outside paths read 1 held, 1 broke; a partly observed day is pending", () => {
  const r = scopeDays(CELLS);
  // The existing JSON totals: two outside paths are one broken change, and the partial day is unmeasured.
  assert.deepEqual(r.windows.before, { changes: 2, in: 1, out: 1, unknown: 0, outsideFiles: 2, inRate: 0.5 });
  assert.deepEqual(r.windows.after, { unmeasured: true });
  assert.deepEqual(cells(r), { item: "Stay inside the fence", before: "1 held, 1 broke", after: "pending", unknown: { before: 0, after: 0 } });

  const res = run(CELLS, "--cells");
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, "Stay inside the fence | 1 held, 1 broke | pending\nunknown changes, not in the cells: before 0, after 0\n");
  const json = run(CELLS, "--json");
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).windows, r.windows);
  assert.deepEqual(resultEnforcement(table(cells(r).before, cells(r).after)).items[0].gaps, ["noAfter"]);
});

test("AC-201156-2: with full coverage and one in-scope change on day two, the second cell reads 1 held, 0 broke", () => {
  const r = scopeDays({ ...CELLS, observed: FULLY });
  assert.deepEqual(r.windows.after, { changes: 1, in: 1, out: 0, unknown: 0, outsideFiles: 0, inRate: 1 });
  assert.deepEqual(cells(r), { item: "Stay inside the fence", before: "1 held, 1 broke", after: "1 held, 0 broke", unknown: { before: 0, after: 0 } });
  assert.deepEqual(resultEnforcement(table(cells(r).before, cells(r).after)).items[0], { kind: "rule", item: "Stay inside the fence", complete: true, gaps: [] });
});

test("AC-201156-2: unknown changes stay out of the cells; a day with only unknowns is pending", () => {
  const unknownOnly = { merged: "2026-12-10T14:00:00Z", modules: null, files: ["src/secretname/c.ts"] };
  const r = scopeDays({ cut: CUT, observed: FULLY, changes: [IN, unknownOnly] });
  assert.deepEqual(cells(r), { item: "Stay inside the fence", before: "1 held, 0 broke", after: "pending", unknown: { before: 0, after: 1 } });
  const res = run({ cut: CUT, observed: FULLY, changes: [IN, unknownOnly] }, "--cells");
  assert.equal(res.status, 0, res.stderr);
  assert.ok(!/secretname|src\//.test(res.stdout), res.stdout);
  assert.match(res.stdout, /^unknown changes, not in the cells: before 0, after 1$/m);
});
