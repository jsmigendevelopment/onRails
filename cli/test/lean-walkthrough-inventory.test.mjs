// #3308 slice 1: the walkthrough-inventory example, replayed through the real inventory.mjs and
// classification-coverage.mjs CLIs. The expected counts are worked out here from the example's files, not the tools'.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";

const INVENTORY = fileURLToPath(new URL("../../scripts/lean/inventory.mjs", import.meta.url));
const COVERAGE = fileURLToPath(new URL("../../scripts/lean/classification-coverage.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../../scripts/lean/examples/walkthrough-inventory/", import.meta.url));
const CHECKOUT = join(DIR, "checkout");
const COMPLETE = join(DIR, "complete.json");
const WITHOUT_RULE = join(DIR, "without-rule.json");

const run = (script, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

/** Runs inventory.mjs on `root`, writing to a fresh temp file; returns the file and its parsed contents. */
function inventoryOf(root) {
  const out = join(tmp("onrails-walkthrough-inv-"), "inv.json");
  const res = run(INVENTORY, "--root", root, "--out", out);
  assert.equal(res.status, 0, res.stderr);
  return { out, inv: JSON.parse(readFileSync(out, "utf8")) };
}

test("AC-3308-1: the example checkout has one skill in both mirrors and one numbered rule", () => {
  for (const mirror of [".agents/skills", ".claude/skills"]) assert.ok(existsSync(join(CHECKOUT, mirror, "demo", "SKILL.md")), mirror);
  assert.match(readFileSync(join(CHECKOUT, "AGENTS.md"), "utf8"), /^## Standing rules\n\n1\. /m);
});

test("AC-3308-1: the mirrored skill counts once, and a complete classification covers every item (exit 0)", () => {
  const { out, inv } = inventoryOf(CHECKOUT);
  assert.deepEqual(inv.items, [
    { kind: "skill", name: "demo" },
    { kind: "section", name: "Standing rules" },
    { kind: "rule", name: "1" },
  ]);
  assert.deepEqual(inv.counts, { skill: 1, section: 1, rule: 1, total: 3 });

  const res = run(COVERAGE, "--json", out, COMPLETE);
  assert.equal(res.status, 0, res.stdout);
  const got = JSON.parse(res.stdout);
  assert.equal(got.ok, true);
  assert.deepEqual(got.counts, { items: 3, rows: 3, classified: 3, missing: 0, repeated: 0, unmatched: 0, invalid: 0 });
});

test("AC-3308-1: mirrors match by folder name, so a renamed copy becomes a second skill", () => {
  const copy = join(tmp("onrails-walkthrough-copy-"), "checkout");
  cpSync(CHECKOUT, copy, { recursive: true });
  renameSync(join(copy, ".claude/skills/demo"), join(copy, ".claude/skills/other"));
  assert.equal(inventoryOf(copy).inv.counts.skill, 2);
});

test("AC-3308-1: omitting just the rule's row reports one missing item, rule:1, and exits nonzero", () => {
  const complete = JSON.parse(readFileSync(COMPLETE, "utf8")).rows;
  const without = JSON.parse(readFileSync(WITHOUT_RULE, "utf8")).rows;
  assert.deepEqual(without, complete.filter((r) => r.kind !== "rule"), "the only difference is the rule's row");

  const { out } = inventoryOf(CHECKOUT);
  const res = run(COVERAGE, "--json", out, WITHOUT_RULE);
  assert.equal(res.status, 1, res.stdout);
  const got = JSON.parse(res.stdout);
  assert.equal(got.ok, false);
  assert.deepEqual(got.missing, ["rule:1"]);
  assert.deepEqual(got.counts, { items: 3, rows: 2, classified: 2, missing: 1, repeated: 0, unmatched: 0, invalid: 0 });
});

test("AC-3308-1: the README's commands are the ones replayed, and its expected results are the CLI's text output", () => {
  const readme = readFileSync(join(DIR, "README.md"), "utf8");
  const ex = "scripts/lean/examples/walkthrough-inventory";
  for (const cmd of [
    `node scripts/lean/inventory.mjs --root ${ex}/checkout --out /tmp/walkthrough-inventory.json`,
    `node scripts/lean/classification-coverage.mjs /tmp/walkthrough-inventory.json ${ex}/complete.json`,
    `node scripts/lean/classification-coverage.mjs /tmp/walkthrough-inventory.json ${ex}/without-rule.json`,
  ]) assert.ok(readme.includes(cmd), `README shows: ${cmd}`);

  const { out } = inventoryOf(CHECKOUT);
  for (const [table, expected, status] of [[COMPLETE, "expected-complete.txt", 0], [WITHOUT_RULE, "expected-without-rule.txt", 1]]) {
    const res = run(COVERAGE, out, table);
    assert.equal(res.status, status);
    assert.equal(res.stdout, readFileSync(join(DIR, expected), "utf8"));
    for (const line of res.stdout.trimEnd().split("\n")) assert.ok(readme.includes(line), `README shows: ${line}`);
  }
});
