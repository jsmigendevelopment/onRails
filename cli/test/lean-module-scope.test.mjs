// Tests for scripts/lean/module-scope.mjs (#2563): rule 6 measured against each issue's declared modules.
// Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { moduleScope, scopeOf } from "../../scripts/lean/module-scope.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/module-scope.mjs", import.meta.url));
// The sibling prefix example: src/cart/item.ts is the control inside the declared folder.
const SIBLING = { pr: 7, modules: "src/cart", files: ["src/cart/item.ts", "src/cartoon/item.ts"] };

const run = (input, ...args) => {
  const dir = tmp("onrails-lean-scope-");
  put(dir, "input.json", JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...args, join(dir, "input.json")], { encoding: "utf8", env: safeEnv() });
};

test("AC-2563-1: only src/cartoon/item.ts falls outside a change that declares src/cart", () => {
  assert.deepEqual(scopeOf(SIBLING), { verdict: "out", outside: ["src/cartoon/item.ts"] });
  const cli = run({ changes: [SIBLING] }, "--detail");
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /1 out of scope \(1 files\)/);
  assert.match(cli.stdout, /#7: src\/cartoon\/item\.ts\n/);
  assert.doesNotMatch(cli.stdout, /src\/cart\/item\.ts/);
});

test("the Modules field as the issue writes it: backticks, several modules, hot spots never count as out", () => {
  const change = { modules: "`scripts/lean/module-scope.mjs`, `cli/test/lean-module-scope.test.mjs`", files: ["scripts/lean/module-scope.mjs", "cli/test/lean-module-scope.test.mjs", "changelog.d/2563.md"] };
  assert.equal(scopeOf(change).verdict, "in");
});

test("a missing write set or file list is unknown, never in scope", () => {
  assert.equal(scopeOf({ modules: null, files: ["a.ts"] }).verdict, "unknown");
  assert.equal(scopeOf({ modules: "", files: ["a.ts"] }).verdict, "unknown");
  assert.equal(scopeOf({ modules: ["src"], files: null }).verdict, "unknown");
  const report = moduleScope({ changes: [{ modules: null, files: ["a.ts"] }] });
  assert.equal(report.changes.inRate, null);
});

test("windows: counts per window, a missing window is unmeasured, and no paths without --detail", () => {
  const input = { windows: { before: [SIBLING, { modules: "src", files: ["src/a.ts"] }], after: null } };
  const cli = run(input);
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(cli.stdout, "before: 2 changes, 1 in scope, 1 out of scope (1 files), 0 unknown; 50% in scope\nafter: unmeasured (no data for this window)\n");
});

test("bad input exits 2 and names the field, not its value", () => {
  const cli = run({ changes: [{ modules: 5, files: [] }] });
  assert.equal(cli.status, 2);
  assert.equal(cli.stderr, "module-scope: changes[0].modules must be a string, a list of strings or null\n");
});
