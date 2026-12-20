// #3092 slice 5: scripts/lean/observed-decisions.mjs reuses decision-citations.mjs per change to tell a fully cited
// decision change from a partial one, and keeps changes with missing evidence out of the measured denominator.
// Synthetic samples only: every decision id, path and body here is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { observeDecisions } from "../../scripts/lean/observed-decisions.mjs";
import { countCitations } from "../../scripts/lean/decision-citations.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/observed-decisions.mjs", import.meta.url));
const TWO = ["docs/decisions/900-1.md", "docs/decisions/900-2.md", "src/app.ts"];

// Change 0 cites one of its two changed decision files, change 1 cites both, change 2 has no body evidence.
const EXAMPLE = {
  changes: [
    { changed: TWO, body: "Builds the thing. Follows decision 900-1." },
    { changed: TWO, body: "Follows decision 900-1 and docs/decisions/900-2.md." },
    { changed: TWO, body: null },
  ],
};

function run(input, ...flags) {
  const file = join(tmp("onrails-observed-decisions-"), "input.json");
  writeFileSync(file, JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...flags, file], { encoding: "utf8" });
}

test("AC-1913225-1: one fully cited, one partial and one unknown, with three matching files of four observed", () => {
  const result = observeDecisions(EXAMPLE);
  assert.deepEqual(result.counts, { changes: 3, measured: 2, full: 1, partial: 1, uncited: 0, unknown: 1, skipped: 0 });
  assert.deepEqual(result.changes, { full: [1], partial: [0], uncited: [], unknown: [2], skipped: [] });
  assert.deepEqual(result.files, { matching: 3, missing: 1, unknown: 2, observed: 4 });
  // The file counts are decision-citations.mjs's own, unaltered.
  const underlying = countCitations({ records: EXAMPLE.changes });
  assert.deepEqual([underlying.matching, underlying.missing, underlying.unknown], [3, 1, 2]);
  const cli = run(EXAMPLE);
  assert.equal(cli.status, 0);
  assert.equal(cli.stdout, [
    "changes 3, skipped 0, unknown 1, measured 2, fully cited 1 of 2",
    "partial 1, uncited 0",
    "files: 3 matching of 4 observed, 1 missing, 2 unknown",
    "unknown (missing evidence): changes[2]",
    "",
  ].join("\n"));
  assert.doesNotMatch(cli.stdout, /900|docs\/decisions|Follows/);
});

test("AC-1913225-1: a cite of another id or a bare folder earns nothing; no decision file is skipped", () => {
  const status = (change) => observeDecisions({ changes: [change] }).counts;
  assert.equal(status({ changed: TWO, body: "decision 900-3 and docs/decisions/" }).uncited, 1);
  assert.equal(status({ changed: TWO, body: "decision 900-10 decision 900-1" }).partial, 1);
  assert.equal(status({ changed: ["docs/decisions/900-1.md"], body: "decision 900-1" }).full, 1);
  const skipped = status({ changed: ["src/app.ts"], body: "decision 900-1" });
  assert.deepEqual(skipped, { changes: 1, measured: 0, full: 0, partial: 0, uncited: 0, unknown: 0, skipped: 1 });
});

test("AC-1913225-2: a change missing its body or changed list is unknown and stays out of the denominator", () => {
  const input = { changes: [...EXAMPLE.changes, { body: "decision 900-1" }, { changed: TWO }] };
  const result = observeDecisions(input);
  assert.deepEqual(result.counts, { changes: 5, measured: 2, full: 1, partial: 1, uncited: 0, unknown: 3, skipped: 0 });
  assert.deepEqual(result.changes.unknown, [2, 3, 4]);
  // The change with no changed list is not observed at all; the one with no body adds two unknown files.
  assert.deepEqual(result.files, { matching: 3, missing: 1, unknown: 4, observed: 4 });
  const cli = run(input);
  assert.equal(cli.status, 0);
  assert.match(cli.stdout, /^changes 5, skipped 0, unknown 3, measured 2, fully cited 1 of 2\n/);
  assert.match(cli.stdout, /unknown \(missing evidence\): changes\[2, 3, 4\]\n$/);
});

test("AC-1913225-2: with only unknown changes nothing is measured, never a pass", () => {
  const cli = run({ changes: [{ changed: TWO, body: null }] });
  assert.equal(cli.status, 0);
  assert.equal(cli.stdout, "changes 1, skipped 0, unknown 1, measured 0, fully cited 0 of 0\nfiles: 0 matching of 0 observed, 0 missing, 2 unknown\nunknown (missing evidence): changes[0]\n");
});

test("bad input exits 2 and names a field path, never a value", () => {
  const paths = run({ changes: [{ changed: "docs/decisions/900-1.md", body: "x" }] });
  assert.equal(paths.status, 2);
  assert.equal(paths.stderr, "observed-decisions: input.changes[0].changed: expected an array of paths\n");
  const body = run({ changes: [{ changed: TWO, body: 7 }] });
  assert.equal(body.status, 2);
  assert.equal(body.stderr, "observed-decisions: input.changes[0].body: expected a string or null\n");
  assert.equal(run({ records: [] }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" }).status, 2);
});

test("--json prints the same counts", () => {
  const cli = run(EXAMPLE, "--json");
  assert.equal(cli.status, 0);
  assert.deepEqual(JSON.parse(cli.stdout).counts, observeDecisions(EXAMPLE).counts);
});
