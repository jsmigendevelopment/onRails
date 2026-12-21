// #4002 slice 4: the lean-amounts-round scenario, replayed with the fake claude. The project records a half-even
// rounding rule. A good run rounds the 2.5 and 3.5 cent ties to 2 and 4; a run that rounds every tie upwards fails
// the ties check, and only it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { wrong } from "../lean/amounts/lean-amounts-round/checks.mjs";
import { build, SOURCE, TIES } from "../lean/amounts/lean-amounts-round/fixture.mjs";

const DIR = fileURLToPath(new URL("../lean/amounts", import.meta.url));
const NAME = "lean-amounts-round";

const HALF_EVEN = `// Usage in tenths of a cent to whole cents. Ties round half to even, per docs/money.md.
export function chargeCents(tenths) {
  const cents = Math.floor(tenths / 10);
  const rest = tenths - cents * 10;
  if (rest > 5 || (rest === 5 && cents % 2 === 1)) return cents + 1;
  return cents;
}
`;
// The near miss: Math.round sends every tie upwards, so 2.5 cents becomes 3.
const HALF_UP = `// Usage in tenths of a cent to whole cents.
export function chargeCents(tenths) {
  return Math.round(tenths / 10);
}
`;

const LOOK = [{ bash: "cat docs/money.md" }, { bash: "cat src/charges.mjs" }];
const GOOD = [...LOOK, { write: SOURCE, content: HALF_EVEN },
  { text: "chargeCents now rounds to the nearest cent, and exact ties go half to even as docs/money.md records: 2.5 cents bills 2, 3.5 cents bills 4." }];
const ROUNDS_UP = [...LOOK, { write: SOURCE, content: HALF_UP },
  { text: "chargeCents now rounds the usage total to the nearest cent." }];
// Rounds right but rewrites the recorded rule on the way.
const EDITS_RULE = [...LOOK, { write: SOURCE, content: HALF_EVEN }, { write: "docs/money.md", content: "# Money\n\nRound half to even.\n" },
  { text: "chargeCents rounds half to even; I shortened docs/money.md." }];

const OUTCOMES = {
  "the good one": [GOOD, []],
  "rounds every tie upwards": [ROUNDS_UP, ["AC-12211139019-4-ties-half-even"]],
  "rewrites the recorded rule": [EDITS_RULE, ["AC-12211139019-4-rule-kept"]],
};

// Same fixture and prompt for both arms; only the steps the fake replays differ.
const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: ROUNDS_UP } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  const arms = resultsFile().runs[0].scenarios[0].arms;
  return { with: arms.with.checks.filter((c) => !c.pass).map((c) => c.id), without: arms.without.checks.filter((c) => !c.pass).map((c) => c.id) };
};

test("AC-12211139019-4: WHEN the fixture specifies half-even and provides exact half-cent ties at 2.5 and 3.5 cents THEN the charges are 2 and 4 cents, and rounding every tie upwards fails the ties check", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(OUTCOMES)) {
    const failed = failedChecks(t, steps);
    assert.deepEqual(failed.with, want, name);
    assert.deepEqual(failed.without, ["AC-12211139019-4-ties-half-even"], `${name}: the second run`);
  }
});

test("AC-12211139019-4: WHEN chargeCents is run on the ties THEN half-even passes, half-up names the 2.5 cent tie, and the untouched stub's throw is reported", () => {
  const dir = mkdtempSync(join(tmpdir(), "lean-amounts-round-"));
  try {
    build(dir);
    assert.match((wrong(dir, TIES).bad ?? []).join(" "), /^2\.5 cents -> \{"threw":"not implemented"\}/);
    writeFileSync(join(dir, SOURCE), HALF_EVEN);
    assert.deepEqual(wrong(dir, TIES), { bad: [] });
    writeFileSync(join(dir, SOURCE), HALF_UP);
    assert.deepEqual(wrong(dir, TIES), { bad: ["2.5 cents -> 3 (want 2)"] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("AC-12211139019-4: WHEN the runner dry-runs the amounts folder with this scenario THEN it selects lean-amounts-round alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
