// Tests for scripts/lean/scope-proof.mjs (#3013 slice 2): rule 6 compared from saved module-scope window counts.
// Inline synthetic fixtures only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { moduleScope } from "../../scripts/lean/module-scope.mjs";
import { EXAMPLE, example, scopeProof } from "../../scripts/lean/scope-proof.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/scope-proof.mjs", import.meta.url));
// The three cases: one change outside on two paths, one inside, one with no module list.
const OUT_TWO = { pr: 1, modules: "src/cart", files: ["src/cart/item.ts", "src/api/a.ts", "src/ui/b.ts"] };
const INSIDE = { pr: 2, modules: "src/cart", files: ["src/cart/total.ts"] };
const NO_MODULES = { pr: 3, modules: null, files: ["src/cart/item.ts"] };

const run = (input, ...args) => {
  const args2 = [SCRIPT, ...args];
  if (input !== undefined) {
    const dir = tmp("onrails-lean-scope-proof-");
    put(dir, "counts.json", JSON.stringify(input));
    args2.push(join(dir, "counts.json"));
  }
  return spawnSync(process.execPath, args2, { encoding: "utf8", env: safeEnv() });
};

test("AC-12191202-1: the comparison matches module-scope's measurement and counts by change", () => {
  const saved = moduleScope({ windows: { before: [OUT_TWO, INSIDE, NO_MODULES], after: [INSIDE] } });
  const result = scopeProof(saved);
  assert.deepEqual(result.windows.before, { inside: 1, outside: 1, known: 2, unknown: 1, changes: 3, outsidePaths: 2, share: 0.5 });
  assert.equal(result.windows.before.share, saved.windows.before.inRate);
  assert.deepEqual(result.windows.after, { inside: 1, outside: 0, known: 1, unknown: 0, changes: 1, outsidePaths: 0, share: 1 });
  assert.deepEqual(result.difference, { share: 0.5 });
  assert.deepEqual(result.missing, []);
  const cli = run(saved);
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(
    cli.stdout,
    "before: 1 of 2 changes inside their fence (50%); 1 outside on 2 paths; 1 without a fence or file list, kept apart\n" +
      "after: 1 of 1 changes inside their fence (100%); 0 outside on 0 paths; 0 without a fence or file list, kept apart\n" +
      "difference (after - before): inside share +0.5\n",
  );
});

test("AC-12191202-1: the worked example runs locally and matches module-scope on the same changes", () => {
  assert.deepEqual(example(), scopeProof(moduleScope(EXAMPLE)));
  const cli = run(undefined, "--example");
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(
    cli.stdout,
    "before: 1 of 2 changes inside their fence (50%); 1 outside on 2 paths; 1 without a fence or file list, kept apart\n" +
      "after: 2 of 2 changes inside their fence (100%); 0 outside on 0 paths; 0 without a fence or file list, kept apart\n" +
      "difference (after - before): inside share +0.5\n",
  );
  const json = JSON.parse(run(undefined, "--json", "--example").stdout);
  assert.deepEqual(json.windows.before, { inside: 1, outside: 1, known: 2, unknown: 1, changes: 3, outsidePaths: 2, share: 0.5 });
});

test("AC-12191202-2: an absent window or count is named as missing evidence, never a pass", () => {
  const saved = moduleScope({ windows: { before: [OUT_TWO, INSIDE, NO_MODULES], after: null } });
  const result = scopeProof(saved);
  assert.deepEqual(result.windows.after, { missing: ["windows.after: unmeasured"] });
  assert.deepEqual(result.difference, { share: null });
  assert.deepEqual(result.missing, ["windows.after: unmeasured"]);
  const cli = run(saved);
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /^after: missing evidence \(windows\.after: unmeasured\)$/m);
  assert.match(cli.stdout, /^difference \(after - before\): not comparable, missing evidence: windows\.after: unmeasured$/m);

  const { out, ...noOut } = saved.windows.before;
  assert.equal(out, 1);
  const partial = scopeProof({ windows: { before: noOut } });
  assert.deepEqual(partial.missing, ["windows.before.out: absent", "windows.after: no saved counts"]);
  assert.equal(partial.difference.share, null);
  assert.deepEqual(scopeProof({}).missing, ["windows.before: no saved counts", "windows.after: no saved counts"]);
});

test("a window with only unknown changes has no share and is not comparable", () => {
  const saved = moduleScope({ windows: { before: [NO_MODULES], after: [INSIDE] } });
  const result = scopeProof(saved);
  assert.equal(result.windows.before.share, null);
  assert.equal(result.difference.share, null);
  assert.match(run(saved).stdout, /difference \(after - before\): not comparable \(a window has no known changes\)\n$/);
});

test("saved counts that contradict themselves exit 2 and name the field, not its value", () => {
  const bad = { windows: { before: { changes: 3, in: 1, out: 1, unknown: 0, outsideFiles: 2, inRate: 0.5 }, after: null } };
  const cli = run(bad);
  assert.equal(cli.status, 2);
  assert.equal(cli.stderr, "scope-proof: windows.before: in + out + unknown is not changes\n");
  const rate = run({ windows: { before: { changes: 2, in: 1, out: 1, unknown: 0, outsideFiles: 1, inRate: 1 } } });
  assert.equal(rate.status, 2);
  assert.equal(rate.stderr, "scope-proof: windows.before.inRate: disagrees with its counts\n");
  assert.equal(run(undefined).status, 2);
});
