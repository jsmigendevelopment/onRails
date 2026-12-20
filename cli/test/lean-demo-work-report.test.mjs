// #3336 slice 2 (M1), AC-3336-2: WHEN the four diagnose-versus-build cases are replayed on each host with one synthetic
// choice changed from correct to its neighbour on only one host THEN the paired report shows seven retained and one
// changed, and blank sheets show eight unavailable. Runs the real scripts/lean/trigger-pairs.mjs against the synthetic
// example in scripts/lean/examples/m1-work-report/ and checks its counts against a result worked out here from the
// answer key and the sheets, so a fixture that merges the hosts or pre-fills a choice fails. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/trigger-pairs.mjs");
const DIR = "scripts/lean/examples/m1-work-report";
const HOSTS = ["claude", "codex"];
const PAIR = ["diagnose", "build"];

const input = (name) => JSON.parse(readFileSync(join(REPO, DIR, name), "utf8"));
const cases = (name) => input(name).cases;

/** The same command a maintainer copies from the README, run from the repo root. */
function run(files, extra = []) {
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...files.map((f) => `${DIR}/${f}`)], {
    cwd: REPO, encoding: "utf8", env: safeEnv(),
  });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent expected result: pair the two sheets by case and host and score them against key.json. */
function expected(beforeName, afterName) {
  const key = new Map(cases("key.json").map((c) => [c.id, c.expected]));
  const side = (name) => new Map(cases(name).map((r) => [`${r.id}|${r.host}`, r.chosen]));
  const [b, a] = [side(beforeName), side(afterName)];
  const r = { retained: 0, changed: 0, unavailable: 0 };
  for (const k of new Set([...b.keys(), ...a.keys()])) {
    const want = key.get(k.split("|")[0]);
    const [x, y] = [b.get(k), a.get(k)];
    if (!x || !y) r.unavailable += 1;
    else if (x === want) r[y === want ? "retained" : "changed"] += 1;
  }
  return r;
}

test("four original cases, two per skill, answer key kept apart from the prompts", () => {
  const prompts = cases("prompts.json");
  const key = cases("key.json");
  assert.deepEqual(prompts.map((p) => p.id), ["wr-01", "wr-02", "wr-03", "wr-04"]);
  assert.deepEqual(key.map((k) => k.id), prompts.map((p) => p.id), "every prompt has one key row, same stable IDs");
  for (const p of prompts) {
    assert.deepEqual(Object.keys(p).sort(), ["id", "request"], "a prompt carries no answer");
    for (const s of PAIR) assert.ok(!p.request.includes(s), `${p.id} does not name ${s}`);
  }
  for (const s of PAIR) assert.equal(key.filter((k) => k.expected === s).length, 2, `two cases for ${s}`);
  for (const k of key) assert.ok(k.why && !k.why.includes("\n"), `${k.id} has a one-line explanation`);
});

test("sheets keep both hosts apart: one row per case and host, expected copied from the key", () => {
  const key = new Map(cases("key.json").map((c) => [c.id, c.expected]));
  for (const name of ["blank-sheet.json", "before.json", "after.json"]) {
    const rows = cases(name);
    assert.equal(rows.length, 8, name);
    assert.equal(new Set(rows.map((r) => `${r.id}|${r.host}`)).size, 8, `${name} has no merged or repeated row`);
    for (const h of HOSTS) assert.equal(rows.filter((r) => r.host === h).length, 4, `${name}: 4 rows on ${h}`);
    for (const r of rows) assert.equal(r.expected, key.get(r.id), `${name} ${r.id} matches the key`);
  }
  assert.ok(cases("blank-sheet.json").every((r) => r.chosen === null), "the blank sheet pre-fills no choice");
});

test("the worked sheets differ by one choice, on one host, from correct to its neighbour", () => {
  const before = cases("before.json");
  const after = cases("after.json");
  assert.ok(before.every((r) => r.chosen === r.expected), "before: every choice is correct");
  const moved = after.filter((r, i) => r.chosen !== before[i].chosen);
  assert.equal(moved.length, 1);
  const [m] = moved;
  assert.equal(m.chosen, PAIR.find((s) => s !== m.expected), "the changed choice is the other skill of the pair");
  assert.ok(after.filter((r) => r.host !== m.host).every((r) => r.chosen === r.expected), "the other host is unchanged");
});

test("AC-3336-2: the paired report shows seven retained and one changed", () => {
  const want = expected("before.json", "after.json");
  assert.deepEqual(want, { retained: 7, changed: 1, unavailable: 0 });
  const got = JSON.parse(run(["before.json", "after.json"], ["--json"]));
  assert.deepEqual(got, { measured: 8, retained: 7, changed: 1, gained: 0, missed: 0, unknown: 0, unavailable: 0 });
  const text = run(["before.json", "after.json"]);
  assert.match(text, /^Retained: 7$/m);
  assert.match(text, /^Changed: 1$/m);
  assert.equal(text, readFileSync(join(REPO, DIR, "expected.md"), "utf8"), "expected.md is the current output");
});

test("AC-3336-2: blank sheets show eight unavailable and score nothing", () => {
  assert.deepEqual(expected("blank-sheet.json", "blank-sheet.json"), { retained: 0, changed: 0, unavailable: 8 });
  const got = JSON.parse(run(["blank-sheet.json", "blank-sheet.json"], ["--json"]));
  assert.deepEqual(got, { measured: 0, retained: 0, changed: 0, gained: 0, missed: 0, unknown: 0, unavailable: 8 });
  const text = run(["blank-sheet.json", "blank-sheet.json"]);
  assert.match(text, /^Unavailable \(no recorded choice on both sides\): 8$/m);
  assert.equal(text, readFileSync(join(REPO, DIR, "expected-blank.md"), "utf8"), "expected-blank.md is the current output");
});

test("the README's copyable commands are the ones the test runs", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  for (const pair of [["before.json", "after.json"], ["blank-sheet.json", "blank-sheet.json"]]) {
    const cmd = `node scripts/lean/trigger-pairs.mjs ${pair.map((f) => `${DIR}/${f}`).join(" ")}`;
    assert.ok(readme.includes(cmd), `README has: ${cmd}`);
  }
});
