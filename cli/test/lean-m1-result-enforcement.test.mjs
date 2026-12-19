// Tests for scripts/lean/result-enforcement.mjs (#3101 slice 3): enforce rows with both a check and two observed
// periods. Synthetic tables only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { InputError, resultEnforcement } from "../../scripts/lean/result-enforcement.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/result-enforcement.mjs", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
function file(prefix, text) {
  const dir = tmp(prefix);
  put(dir, "tables.md", text);
  return join(dir, "tables.md");
}

const doc = (classification, compliance) => [
  "# Lean core", "", "## Classification (#9001)", "", "| Kind | Item | Group | Reason | Carried by |", "|---|---|---|---|---|",
  ...classification, "", "## Compliance (#9002)", "", "| Kind | Item | Guard | Guard test | Measure | Before | After |",
  "|---|---|---|---|---|---|---|", ...compliance, "", "## Later", "", "| rule | Ignored | enforce | x | — |", "",
].join("\n");
const enforce = (kind, item) => `| ${kind} | ${item} | enforce | Synthetic | #9003 |`;
const comply = (kind, item, guard, before, after) =>
  `| ${kind} | ${item} | ${guard} | \`cli/test/x.test.mjs\` | \`scripts/lean/x.mjs\` | ${before} | ${after} |`;

/** AC-12-3 example: one complete row, one with no guard, one missing its after data; plus a keep row that is not counted. */
const EXAMPLE = doc(
  [enforce("rule", "Alpha"), enforce("skill", "beta"), enforce("section", "Gamma"), "| rule | Delta | keep | Synthetic | — |"],
  [
    comply("rule", "Alpha", "`scripts/guard-a.mjs`", "3 held, 1 broke", "4 held, 0 broke"),
    comply("skill", "beta", "none yet", "2 held, 2 broke", "3 held, 1 broke"),
    comply("section", "Gamma", "`scripts/guard-g.mjs`", "5 held, 0 broke", "pending"),
  ],
);

test("AC-12-3: one of three complete, the no-guard and missing-after gaps told apart", () => {
  const path = file("onrails-lean-result-enforcement-", EXAMPLE);
  const out = run("--json", path);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), {
    enforce: 3,
    complete: 1,
    gaps: { noComplianceRow: 0, noGuard: 1, noBefore: 0, noAfter: 1 },
    items: [
      { kind: "rule", item: "Alpha", complete: true, gaps: [] },
      { kind: "skill", item: "beta", complete: false, gaps: ["noGuard"] },
      { kind: "section", item: "Gamma", complete: false, gaps: ["noAfter"] },
    ],
  });
  // Names and aggregates only: no guard text, paths or file names.
  for (const leak of [path, "tables.md", "guard-a", "scripts/", "held"]) assert.ok(!out.stdout.includes(leak), leak);
  const table = run(path);
  assert.equal(table.status, 0, table.stderr);
  assert.match(table.stdout, /^1 of 3 enforce rows have a check and two observed periods$/m);
  assert.match(table.stdout, /no guard 1, no before data 0, no after data 1/);
  assert.match(table.stdout, /\| section \| Gamma \| no \| noAfter \|/);
});

test("contrast: placeholders are never proof, and a missing compliance row is its own gap", () => {
  const r = resultEnforcement(doc(
    [enforce("rule", "Alpha"), enforce("rule", "Beta"), enforce("rule", "Gamma"), enforce("rule", "Delta")],
    [
      comply("rule", "Alpha", "—", "pending", "pending"),
      comply("rule", "Beta", "pending", "held", "1 held"),
      comply("rule", "Gamma", "`scripts/guard.mjs`", "0 held, 0 broke", "0 held, 0 broke"),
    ],
  ));
  assert.equal(r.enforce, 4);
  assert.equal(r.complete, 1);
  assert.deepEqual(r.gaps, { noComplianceRow: 1, noGuard: 2, noBefore: 2, noAfter: 2 });
  assert.deepEqual(r.items.map((i) => [i.item, i.gaps]), [
    ["Alpha", ["noGuard", "noBefore", "noAfter"]],
    ["Beta", ["noGuard", "noBefore", "noAfter"]],
    ["Gamma", []],
    ["Delta", ["noComplianceRow"]],
  ]);
});

test("contrast: an empty table is not a success, and bad input exits 2", () => {
  const empty = run("--json", file("onrails-lean-result-enforcement-empty-", doc([], [])));
  assert.equal(empty.status, 1);
  assert.deepEqual(JSON.parse(empty.stdout), { enforce: 0, complete: 0, gaps: { noComplianceRow: 0, noGuard: 0, noBefore: 0, noAfter: 0 }, items: [] });
  assert.equal(run("--json").status, 2);
  assert.equal(run("--json", "/nonexistent/onrails-none.md").status, 2);
  assert.equal(run(file("onrails-lean-result-enforcement-bad-", "# no tables\n")).status, 2);
  const twice = doc([enforce("rule", "Alpha")], [comply("rule", "Alpha", "x", "pending", "pending"), comply("rule", "Alpha", "x", "pending", "pending")]);
  assert.throws(() => resultEnforcement(twice), InputError);
  assert.throws(() => resultEnforcement(doc([enforce("rule", "A"), enforce("rule", "A")], [])), InputError);
});
