// Tests for scripts/lean/cut-inventory.mjs (#3009 slice 2): which cut rows have left the inventory, with absent keep
// or enforce rows kept apart. Synthetic classification and inventory files only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { cutInventory, format } from "../../scripts/lean/cut-inventory.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/cut-inventory.mjs", import.meta.url));
const item = (kind, name) => ({ kind, name });
const row = (kind, name, decision) => ({ kind, name, decision, reason: "synthetic reason" });

// A retired skill (cut, gone), a cut section still present, a missing keep row, and steady rows of each decision.
const CLASSIFICATION = {
  rows: [
    row("skill", "retired", "cut"),
    row("skill", "core", "keep"),
    row("skill", "checked", "enforce"),
    row("section", "Old notes", "cut"),
    row("section", "Safety", "keep"),
    row("rule", "3", "keep"),
    row("rule", "10", "cut"),
    row("rule", "11", "cut"),
  ],
};
const INVENTORY = { items: [item("skill", "core"), item("skill", "checked"), item("section", "Old notes"), item("section", "Safety"), item("rule", "11"), item("rule", "12")] };

function run(classification, inventory, ...flags) {
  const dir = tmp("onrails-lean-cuts-");
  if (classification !== undefined) put(dir, "rows.json", JSON.stringify(classification));
  if (inventory !== undefined) put(dir, "inv.json", JSON.stringify(inventory));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "rows.json"), join(dir, "inv.json")], { encoding: "utf8", env: safeEnv() });
}

test("AC-12190802-1: a retired skill has left, a cut section is still loaded, and a missing keep row stays apart", () => {
  const r = cutInventory(CLASSIFICATION, INVENTORY);
  assert.equal(r.ok, true);
  assert.deepEqual(r.cuts, { left: ["skill:retired", "rule:10"], remaining: ["section:Old notes", "rule:11"] });
  assert.deepEqual(r.absent, [{ item: "rule:3", decision: "keep" }]);
  assert.deepEqual(r.counts, { cut: 4, left: 2, remaining: 2, absent: 1, unobserved: 0 });
  const out = run(CLASSIFICATION, INVENTORY);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, [
    "cut 4: left startup 2, still loaded 2; keep or enforce rows absent 1; not compared 0",
    "left: skill:retired",
    "left: rule:10",
    "still loaded: section:Old notes",
    "still loaded: rule:11",
    "absent keep row: rule:3",
    "ok: every row compared with the inventory",
    "",
  ].join("\n"));
  assert.doesNotMatch(out.stdout, /synthetic reason/);
});

test("AC-12190802-1: kind and name match together, so a same-named item of another kind doesn't hide a cut", () => {
  const r = cutInventory({ rows: [row("skill", "build", "cut"), row("section", "build", "keep")] }, { items: [item("section", "build"), item("skill", "other")] });
  assert.deepEqual(r.cuts.left, ["skill:build"]);
  assert.deepEqual(r.absent, []);
});

test("AC-12190802-2: an absent input or an unobserved kind is named as missing evidence, never counted as a cut that left", () => {
  const none = cutInventory(CLASSIFICATION, undefined);
  assert.equal(none.ok, false);
  assert.deepEqual(none.missing, ["inventory: no inventory was supplied"]);
  assert.deepEqual(none.counts, { cut: 0, left: 0, remaining: 0, absent: 0, unobserved: 0 });
  assert.deepEqual(cutInventory(undefined, INVENTORY).missing, ["classification: no classification rows were supplied"]);

  // The inventory has no rule items at all: the rule cuts are unobserved, not "left".
  const noRules = cutInventory(CLASSIFICATION, { items: INVENTORY.items.filter((i) => i.kind !== "rule") });
  assert.equal(noRules.ok, false);
  assert.deepEqual(noRules.missing, ["inventory: no rule items, so rule rows can't be compared"]);
  assert.deepEqual(noRules.cuts.left, ["skill:retired"]);
  assert.deepEqual(noRules.unobserved.map((u) => u.item), ["rule:3", "rule:10", "rule:11"]);
  assert.match(format(noRules), /^missing evidence: inventory: no rule items/m);

  const out = run(CLASSIFICATION, undefined);
  assert.equal(out.status, 1);
  assert.match(out.stdout, /^missing evidence: inventory: no inventory was supplied$/m);
  assert.match(out.stdout, /^not ok: evidence is missing, so the comparison is incomplete$/m);
});

test("bad input exits 2", () => {
  assert.throws(() => cutInventory({ rows: [row("skill", "a", "drop")] }, INVENTORY), /decision: expected keep, enforce, cut/);
  assert.throws(() => cutInventory({}, INVENTORY), /expected \{ "rows": \[\] \}/);
  assert.equal(run(CLASSIFICATION, INVENTORY, "--bogus").status, 2);
  const bad = run({ rows: [row("tool", "x", "cut")] }, INVENTORY);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /kind: expected skill, section, rule/);
});
