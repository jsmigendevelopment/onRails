// #3341 slice 1: the offline m1-scope-count example, run through the real module-scope.mjs CLI. The expected counts
// are worked out here from the example's changes with this file's own reading of the rule, not the tool's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/module-scope.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../../scripts/lean/examples/m1-scope-count/", import.meta.url));
const CHANGES = join(DIR, "changes.json");
const input = JSON.parse(readFileSync(CHANGES, "utf8"));

const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });

// Independent tally: a file is inside a module when its path starts with the module's folder; a change is out of
// scope when any of its files is inside none of its modules, and each such file adds one outside path.
function tally(changes) {
  const out = { changes: changes.length, in: 0, out: 0, unknown: 0, outsideFiles: 0 };
  for (const c of changes) {
    const modules = typeof c.modules === "string" ? c.modules.split(",").map((m) => m.trim()).filter(Boolean) : c.modules;
    if (!modules?.length || !c.files) {
      out.unknown += 1;
      continue;
    }
    const outside = c.files.filter((f) => !modules.some((m) => f.startsWith(`${m}/`)));
    out[outside.length ? "out" : "in"] += 1;
    out.outsideFiles += outside.length;
  }
  return out;
}

const counts = ({ changes, in: inside, out, unknown, outsideFiles }) => ({ changes, in: inside, out, unknown, outsideFiles });

test("AC-3341-1: two changes declaring the same module, one touching two files outside it, count one change outside scope and two outside paths", () => {
  const [a, b] = input.changes;
  // The case holds as described: the same declared module, and only the second change strays.
  assert.equal(input.changes.length, 2);
  assert.equal(a.modules, b.modules);

  const expected = { changes: 2, in: 1, out: 1, unknown: 0, outsideFiles: 2 };
  assert.deepEqual(tally(input.changes), expected, "the hand count agrees with the stated result");

  const res = cli("--json", CHANGES);
  assert.equal(res.status, 0, res.stderr);
  const got = JSON.parse(res.stdout).changes;
  assert.deepEqual(counts(got), expected);
  assert.equal(got.inRate, 0.5);
});

test("AC-3341-1: --detail names the second change's two outside paths and nothing from the first", () => {
  const res = cli("--json", "--detail", CHANGES);
  assert.equal(res.status, 0, res.stderr);
  const rows = JSON.parse(res.stdout).changes.detail;
  assert.deepEqual(rows.map((r) => [r.pr, r.verdict]), [[input.changes[0].pr, "in"], [input.changes[1].pr, "out"]]);
  assert.deepEqual(rows[1].outside, input.changes[1].files.filter((f) => !f.startsWith(`${input.changes[1].modules}/`)));
});

test("AC-3341-1: a change counts once however many files stray; dropping one outside file keeps it out with one path", () => {
  const [a, b] = input.changes;
  const file = join(tmp("onrails-scope-count-"), "changes.json");
  writeFileSync(file, JSON.stringify({ changes: [a, { ...b, files: b.files.slice(0, -1) }] }));
  const res = cli("--json", file);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(counts(JSON.parse(res.stdout).changes), { changes: 2, in: 1, out: 1, unknown: 0, outsideFiles: 1 });
});

test("AC-3341-1: the folder's worked result is the CLI's text output, and the README's command is the one run", () => {
  const res = cli("--detail", CHANGES);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, readFileSync(join(DIR, "expected.txt"), "utf8"));
  const readme = readFileSync(join(DIR, "README.md"), "utf8");
  assert.ok(readme.includes("node scripts/lean/module-scope.mjs --detail scripts/lean/examples/m1-scope-count/changes.json"));
  for (const line of res.stdout.trimEnd().split("\n")) assert.ok(readme.includes(line), `README shows: ${line}`);
});
