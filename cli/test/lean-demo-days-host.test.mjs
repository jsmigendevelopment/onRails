// #3343 slice 3 (M1), AC-3343-3: WHEN one host gains three invocations while the other loses three for the same skill
// THEN show both opposite changes even with a flat combined total. Runs the real scripts/lean/target-pair.mjs against
// the synthetic example in scripts/lean/examples/m1-days-host/ and checks its counts against an expected result worked
// out here from the input files, so a wrong report cannot pass on its exit code alone. Synthetic data, no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/target-pair.mjs");
const DIR = "scripts/lean/examples/m1-days-host";
const ARGS = ["--keep", `${DIR}/keep.json`, `${DIR}/before.json`, `${DIR}/after.json`];
const HOSTS = ["claude", "codex"];

const input = (name) => JSON.parse(readFileSync(join(REPO, DIR, name), "utf8"));

/** The same command a maintainer copies from the README, run from the repo root. */
function run(extra = []) {
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...ARGS], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent expected result: per-host and summed counts read straight from the two day files. */
function expected() {
  const [before, after] = [input("before.json"), input("after.json")];
  const per = Object.fromEntries(HOSTS.map((h) => [h, {
    before: before.skills.build[h].invocations,
    after: after.skills.build[h].invocations,
  }]));
  const sum = (side) => HOSTS.reduce((n, h) => n + per[h][side], 0);
  return { per, total: { before: sum("before"), after: sum("after") } };
}

test("the example inputs are the case: +3 on one host, -3 on the other, flat total, loads unchanged", () => {
  const { per, total } = expected();
  assert.equal(per.claude.after - per.claude.before, 3);
  assert.equal(per.codex.after - per.codex.before, -3);
  assert.equal(total.after, total.before);
  const [before, after] = [input("before.json"), input("after.json")];
  for (const h of HOSTS) assert.equal(after.skills.build[h].loads, before.skills.build[h].loads, `${h} loads stay flat`);
  assert.deepEqual(input("keep.json").rows.map((r) => [r.name, r.decision]), [["build", "keep"]]);
});

test("AC-3343-3: --json shows both opposite host changes and flags the flat total", () => {
  const result = JSON.parse(run(["--json"]));
  const { per, total } = expected();
  const row = result.skills.build;
  assert.deepEqual(Object.keys(result.skills), ["build"], "only the kept skill is compared");
  assert.deepEqual(row.claude.invocations, { before: per.claude.before, after: per.claude.after, delta: 3, direction: "up" });
  assert.deepEqual(row.codex.invocations, { before: per.codex.before, after: per.codex.after, delta: -3, direction: "down" });
  assert.deepEqual(row.total.invocations, { before: total.before, after: total.after, delta: 0, direction: "same" });
  for (const h of [...HOSTS, "total"]) assert.equal(row[h].loads.direction, "same", `${h} loads unchanged`);
  assert.deepEqual(result.changed, [
    { skill: "build", host: "claude", measure: "invocations", direction: "up", delta: 3 },
    { skill: "build", host: "codex", measure: "invocations", direction: "down", delta: -3 },
  ]);
  assert.deepEqual(result.offset, [{ skill: "build", measure: "invocations" }]);
  assert.deepEqual(result.missing, []);
});

test("AC-3343-3: the Markdown report names both changes and matches the worked result in the folder", () => {
  const text = run();
  const { per, total } = expected();
  assert.ok(text.includes(`| build | Claude Code | ${per.claude.before} -> ${per.claude.after} (up +3) |`), text);
  assert.ok(text.includes(`| build | Codex | ${per.codex.before} -> ${per.codex.after} (down -3) |`), text);
  assert.ok(text.includes(`| build | Total | ${total.before} -> ${total.after} (same 0) |`), text);
  assert.match(text, /^Changed: build on Claude Code, invocations up \+3$/m);
  assert.match(text, /^Changed: build on Codex, invocations down -3$/m);
  assert.match(text, /^Hidden in the total: build invocations moved between hosts, total unchanged$/m);
  assert.match(text, /^Missing evidence: none$/m);
  assert.equal(text, readFileSync(join(REPO, DIR, "expected.md"), "utf8"), "expected.md is the current output");
});

test("the README's copyable command is the one the test runs", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/target-pair.mjs ${ARGS.join(" ")}`), "README command matches");
});
