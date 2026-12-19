// Tests for scripts/lean/result-classification.mjs (#3101 slice 2): which kit items still lack a recorded disposition,
// split into missing and retired, with totals per kind. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { format, summarize } from "../../scripts/lean/result-classification.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/result-classification.mjs", import.meta.url));
const item = (kind, name) => ({ kind, name });
const row = (kind, name, decision = "keep", reason = "synthetic-private-reason") => ({ kind, name, decision, reason });
const INVENTORY = { items: [item("skill", "alpha"), item("skill", "beta"), item("rule", "1"), item("rule", "2"), item("section", "Gamma")] };

function run(inventory, classification, ...flags) {
  const dir = tmp("onrails-lean-m1-cls-");
  put(dir, "inv.json", typeof inventory === "string" ? inventory : JSON.stringify(inventory));
  put(dir, "rows.json", JSON.stringify(classification));
  return { dir, out: spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "inv.json"), join(dir, "rows.json")], { encoding: "utf8", env: safeEnv() }) };
}

test("AC-12-2: one missing classification and one retired record are separated, with totals per kind", () => {
  // rule:2 has no row (missing); skill:old has a row but is no longer in the kit (retired).
  const rows = { rows: [row("skill", "alpha"), row("skill", "beta", "cut"), row("rule", "1", "enforce"), row("section", "Gamma"), row("skill", "old", "cut")] };
  const r = summarize(INVENTORY, rows);
  assert.equal(r.status, "gaps");
  assert.deepEqual(r.missing, ["rule:2"]);
  assert.deepEqual(r.retired, ["skill:old"]);
  assert.deepEqual(r.byKind, {
    skills: { items: 2, classified: 2, missing: 0, retired: 1 },
    rules: { items: 2, classified: 1, missing: 1, retired: 0 },
    sections: { items: 1, classified: 1, missing: 0, retired: 0 },
  });
  assert.deepEqual(r.total, { items: 5, classified: 4, missing: 1, retired: 1, repeated: 0, invalid: 0 });

  const { dir, out } = run(INVENTORY, rows, "--json");
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), r);
  assert.doesNotMatch(out.stdout, /synthetic-private-reason/);
  assert.ok(!out.stdout.includes(dir), "output never includes file paths");
});

test("contrasting input: a complete table exits zero with exact totals", () => {
  const rows = { rows: [row("skill", "alpha"), row("skill", "beta", "cut"), row("rule", "1", "enforce"), row("rule", "2"), row("section", "Gamma", "cut")] };
  const r = summarize(INVENTORY, rows);
  assert.equal(r.status, "complete");
  assert.deepEqual(r.total, { items: 5, classified: 5, missing: 0, retired: 0, repeated: 0, invalid: 0 });
  assert.deepEqual(r.byKind.rules, { items: 2, classified: 2, missing: 0, retired: 0 });
  const { out } = run(INVENTORY, rows);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^items 5, classified 5, missing 0, retired 0, repeated 0, invalid 0$/m);
  assert.match(out.stdout, /^complete: /m);
});

test("an empty inventory is unmeasured, not success", () => {
  const r = summarize({ items: [] }, { rows: [] });
  assert.equal(r.status, "unmeasured");
  assert.deepEqual(r.total, { items: 0, classified: 0, missing: 0, retired: 0, repeated: 0, invalid: 0 });
  const { out } = run({ items: [] }, { rows: [] });
  assert.equal(out.status, 1);
  assert.match(out.stdout, /^unmeasured: /m);
});

test("a repeated or invalid row keeps the result from counting as complete", () => {
  const base = [row("skill", "alpha"), row("skill", "beta"), row("rule", "1"), row("section", "Gamma")];
  assert.equal(summarize(INVENTORY, { rows: [...base, row("rule", "2"), row("rule", "2", "cut")] }).status, "gaps");
  const invalid = summarize(INVENTORY, { rows: [...base, row("rule", "2", "maybe")] });
  assert.equal(invalid.status, "gaps");
  assert.equal(invalid.total.invalid, 1);
  assert.equal(invalid.total.missing, 0);
});

test("a retired item named by two rows is counted once", () => {
  const rows = { rows: [row("skill", "alpha"), row("skill", "beta"), row("rule", "1"), row("rule", "2"), row("section", "Gamma"), row("rule", "9"), row("rule", "9", "cut")] };
  const r = summarize(INVENTORY, rows);
  assert.deepEqual(r.retired, ["rule:9"]);
  assert.equal(r.byKind.rules.retired, 1);
  assert.match(format(r), /^retired: rule:9$/m);
});

test("bad input and arguments exit 2", () => {
  assert.throws(() => summarize({ items: [item("tool", "a")] }, { rows: [] }), /kind: expected skill, section, rule/);
  assert.equal(run("{ not json", { rows: [] }).out.status, 2);
  const usage = spawnSync(process.execPath, [SCRIPT, "--json"], { encoding: "utf8", env: safeEnv() });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /^usage: /);
});
