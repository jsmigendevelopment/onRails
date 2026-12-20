// #3338 slice 1 (M1), AC-3338-1: WHEN the four review-versus-preview cases are replayed on each host with one synthetic
// choice changed from correct to its neighbour on only one host THEN the paired report shows seven retained and one
// changed, and blank sheets show eight unavailable. Runs the real scripts/lean/trigger-pairs.mjs against the synthetic
// example in scripts/lean/examples/m1-proof-review/ and checks its counts against an expected result worked out here
// from the key and the sheets, so a wrong report cannot pass on its exit code alone. Synthetic data, no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/trigger-pairs.mjs");
const DIR = "scripts/lean/examples/m1-proof-review";
const HOSTS = ["claude", "codex"];
const SKILLS = ["pr-review", "qa"];
const PAIRED = [`${DIR}/before.json`, `${DIR}/after.json`];
const BLANK = [`${DIR}/blank.json`, `${DIR}/blank.json`];

const file = (name) => readFileSync(join(REPO, DIR, name), "utf8");
const sheet = (name) => JSON.parse(file(name)).cases;
const key = () => JSON.parse(file("key.json")).cases;
const filled = (v) => typeof v === "string" && v.trim() !== "";

/** The same command a maintainer copies from the README, run from the repo root. */
function run(args, extra = []) {
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent expected result: each key case on each host, compared before and after by hand. */
function expected(beforeName, afterName) {
  const find = (rows, id, host) => rows.find((r) => r.id === id && r.host === host);
  const [before, after] = [sheet(beforeName), sheet(afterName)];
  const r = { measured: 0, retained: 0, changed: 0, unavailable: 0 };
  for (const { id, expected: want } of key()) {
    for (const host of HOSTS) {
      const x = find(before, id, host);
      const y = find(after, id, host);
      if (!filled(x?.chosen) || !filled(y?.chosen)) { r.unavailable += 1; continue; }
      r.measured += 1;
      if (x.chosen === want) r[y.chosen === want ? "retained" : "changed"] += 1;
    }
  }
  return r;
}

test("the example is the case: four cases split two and two, key kept apart from the prompts", () => {
  const cases = key();
  assert.equal(cases.length, 4);
  assert.equal(new Set(cases.map((c) => c.id)).size, 4, "stable, distinct IDs");
  for (const s of SKILLS) {
    assert.equal(cases.filter((c) => c.expected === s).length, 2, `two cases for ${s}`);
    assert.ok(existsSync(join(REPO, ".agents/skills", s, "SKILL.md")), `${s} is an existing kit skill`);
  }
  for (const c of cases) assert.ok(filled(c.why) && !c.why.includes("\n"), `${c.id} has a one-line explanation`);
  const prompts = file("prompts.md");
  for (const c of cases) assert.match(prompts, new RegExp(`^\\| ${c.id} \\| .+ \\|$`, "m"), `${c.id} has a request`);
  for (const s of SKILLS) assert.ok(!prompts.includes(s), `prompts.md does not give away ${s}`);
});

test("each sheet keeps the two hosts apart: one row per case and host, expected copied from the key", () => {
  const want = new Map(key().map((c) => [c.id, c.expected]));
  for (const name of ["blank.json", "before.json", "after.json"]) {
    const rows = sheet(name);
    assert.equal(rows.length, want.size * HOSTS.length, `${name} has eight rows`);
    for (const host of HOSTS) {
      assert.deepEqual(rows.filter((r) => r.host === host).map((r) => r.id).sort(), [...want.keys()].sort(), `${name} ${host}`);
    }
    for (const r of rows) assert.equal(r.expected, want.get(r.id), `${name} ${r.id} ${r.host} expected`);
  }
  assert.ok(sheet("blank.json").every((r) => !filled(r.chosen)), "the blank sheet pre-fills no choice");
});

test("the after sheet differs from before in exactly one choice, on one host, moved to its neighbour", () => {
  const before = sheet("before.json");
  const after = sheet("after.json");
  assert.ok(before.every((r) => r.chosen === r.expected), "before: every choice correct");
  const moved = after.filter((r, i) => r.chosen !== before[i].chosen);
  assert.equal(moved.length, 1);
  const [m] = moved;
  assert.deepEqual(SKILLS.filter((s) => s !== m.expected), [m.chosen], "moved to the neighbour skill");
  const twin = after.find((r) => r.id === m.id && r.host !== m.host);
  assert.equal(twin.chosen, twin.expected, "the same case on the other host stays correct");
});

test("AC-3338-1: the paired report shows seven retained and one changed", () => {
  const want = expected("before.json", "after.json");
  assert.deepEqual(want, { measured: 8, retained: 7, changed: 1, unavailable: 0 });
  const r = JSON.parse(run(PAIRED, ["--json"]));
  assert.deepEqual(
    { measured: r.measured, retained: r.retained, changed: r.changed, unavailable: r.unavailable },
    want,
  );
  assert.deepEqual([r.gained, r.missed, r.unknown], [0, 0, 0]);
  const text = run(PAIRED);
  assert.match(text, /^Trigger pairs from 8 measured cases \(0 unavailable, not scored\)\.$/m);
  assert.match(text, /^Retained: 7$/m);
  assert.match(text, /^Changed: 1$/m);
  assert.equal(text, file("expected.md"), "expected.md is the current output");
});

test("AC-3338-1: blank sheets show eight unavailable and credit nothing", () => {
  const want = expected("blank.json", "blank.json");
  assert.deepEqual(want, { measured: 0, retained: 0, changed: 0, unavailable: 8 });
  const r = JSON.parse(run(BLANK, ["--json"]));
  assert.deepEqual(r, { measured: 0, retained: 0, changed: 0, gained: 0, missed: 0, unknown: 0, unavailable: 8 });
  const text = run(BLANK);
  assert.match(text, /^Unavailable \(no recorded choice on both sides\): 8$/m);
  assert.equal(text, file("expected-blank.md"), "expected-blank.md is the current output");
});

test("the README's copyable commands are the ones the test runs", () => {
  const readme = file("README.md");
  assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${PAIRED.join(" ")}`), "paired command");
  assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${BLANK.join(" ")}`), "blank command");
});
