// #3338 slice 4 (M1), AC-3338-4: WHEN the four cases are replayed on each host with one synthetic choice changed from
// correct to its neighbour on only one host THEN the paired report shows seven retained and one changed; blank sheets
// show eight unavailable. Runs the real scripts/lean/trigger-pairs.mjs against the example in
// scripts/lean/examples/m1-proof-source/ and checks its counts against an expected result worked out here from the
// answer key and the sheets, so a fixture that merges the hosts or pre-fills a choice fails. Synthetic data, no model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/trigger-pairs.mjs");
const DIR = "scripts/lean/examples/m1-proof-source";
const PAIR = [`${DIR}/before.json`, `${DIR}/after.json`];
const BLANK = [`${DIR}/blank-sheet.json`, `${DIR}/blank-sheet.json`];
const HOSTS = ["claude", "codex"];
const NEIGHBOUR = { research: "writing-for-agents", "writing-for-agents": "research" };

const input = (name) => JSON.parse(readFileSync(join(REPO, DIR, name), "utf8"));

/** The same command a maintainer copies from the README, run from the repo root. */
function run(args) {
  const out = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent expected counts: each answer-key case on each host, compared across the two sheets by hand. */
function expected(beforeName, afterName) {
  const key = new Map(input("answer-key.json").cases.map((c) => [c.id, c.expected]));
  const pick = (name) => new Map(input(name).cases.map((c) => [`${c.id}|${c.host}`, c.chosen]));
  const [b, a] = [pick(beforeName), pick(afterName)];
  const r = { measured: 0, retained: 0, changed: 0, unavailable: 0 };
  for (const [id, want] of key) {
    for (const h of HOSTS) {
      const x = b.get(`${id}|${h}`);
      const y = a.get(`${id}|${h}`);
      if (!x || !y) { r.unavailable += 1; continue; }
      r.measured += 1;
      if (x === want) r[y === want ? "retained" : "changed"] += 1;
    }
  }
  return r;
}

test("the example is the case: four cases, two per skill, eight rows per sheet, one neighbour change on one host", () => {
  const prompts = input("prompts.json").cases;
  const key = input("answer-key.json").cases;
  assert.deepEqual(prompts.map((c) => c.id), key.map((c) => c.id), "stable IDs line up");
  for (const c of prompts) assert.deepEqual(Object.keys(c), ["id", "prompt"], "prompts carry no answer");
  assert.deepEqual(key.map((c) => c.expected).sort(), ["research", "research", "writing-for-agents", "writing-for-agents"]);
  for (const c of key) assert.ok(c.why && !c.why.includes("\n"), `${c.id} has a one-line explanation`);
  const keyOf = new Map(key.map((c) => [c.id, c.expected]));
  for (const name of ["blank-sheet.json", "before.json", "after.json"]) {
    const rows = input(name).cases;
    assert.equal(rows.length, 8, `${name} has every case on every host`);
    assert.deepEqual(new Set(rows.map((r) => `${r.id}|${r.host}`)).size, 8, `${name} keeps the hosts apart`);
    for (const r of rows) assert.equal(r.expected, keyOf.get(r.id), `${name} ${r.id} matches the key`);
  }
  assert.ok(input("blank-sheet.json").cases.every((r) => r.chosen === null), "the blank sheet is not pre-filled");
  assert.ok(input("before.json").cases.every((r) => r.chosen === r.expected), "before: all correct");
  const diff = input("after.json").cases.filter((r) => r.chosen !== r.expected);
  assert.equal(diff.length, 1, "exactly one choice moved");
  assert.equal(diff[0].chosen, NEIGHBOUR[diff[0].expected], "it moved to its neighbour");
});

test("AC-3338-4: the paired report shows seven retained and one changed", () => {
  const want = expected("before.json", "after.json");
  assert.deepEqual(want, { measured: 8, retained: 7, changed: 1, unavailable: 0 });
  const got = JSON.parse(run(["--json", ...PAIR]));
  assert.deepEqual(got, { ...want, gained: 0, missed: 0, unknown: 0 });
  const text = run(PAIR);
  assert.match(text, /^Retained: 7$/m);
  assert.match(text, /^Changed: 1$/m);
  assert.equal(text, readFileSync(join(REPO, DIR, "expected.md"), "utf8"), "expected.md is the current output");
});

test("AC-3338-4: blank sheets show eight unavailable and nothing measured", () => {
  const want = expected("blank-sheet.json", "blank-sheet.json");
  assert.deepEqual(want, { measured: 0, retained: 0, changed: 0, unavailable: 8 });
  const got = JSON.parse(run(["--json", ...BLANK]));
  assert.deepEqual(got, { ...want, gained: 0, missed: 0, unknown: 0 });
  assert.equal(run(BLANK), readFileSync(join(REPO, DIR, "expected-blank.md"), "utf8"), "expected-blank.md is current");
});

test("the README's copyable commands are the ones the test runs", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  for (const args of [PAIR, BLANK]) {
    assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${args.join(" ")}`), "README command matches");
  }
});
