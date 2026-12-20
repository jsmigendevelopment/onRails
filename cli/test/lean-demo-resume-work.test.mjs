// #3312 slice 2 (M1), AC-3312-2: WHEN the four overnight-versus-start cases are replayed on each host with one synthetic
// choice changed from correct to its neighbour on only one host THEN the paired report shows seven retained and one
// changed, and blank sheets show eight unavailable. Runs the real scripts/lean/trigger-pairs.mjs against the synthetic
// example in scripts/lean/examples/m1-resume-work/ and checks its counts against an expected result worked out here from
// the prompts, key and sheets, so a fixture that merges the two hosts or pre-fills a choice cannot pass. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/trigger-pairs.mjs");
const DIR = "scripts/lean/examples/m1-resume-work";
const HOSTS = ["claude", "codex"];
const SKILLS = ["back", "coordinate"];
const NEIGHBOUR = { back: "coordinate", coordinate: "back" };

const input = (name) => JSON.parse(readFileSync(join(REPO, DIR, name), "utf8"));
const file = (name) => `${DIR}/${name}`;

/** The same command a maintainer copies from the README, run from the repo root. */
function run(args) {
  const out = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent expected result: pair the two sheets by id and host against the key, without the script's code. */
function expected(beforeName, afterName) {
  const key = new Map(input("key.json").map((k) => [k.id, k.expected]));
  const side = (name) => new Map(input(name).map((r) => [`${r.id}|${r.host}`, r]));
  const [b, a] = [side(beforeName), side(afterName)];
  const r = { measured: 0, retained: 0, changed: 0, gained: 0, missed: 0, unknown: 0, unavailable: 0 };
  for (const id of key.keys()) for (const host of HOSTS) {
    const x = b.get(`${id}|${host}`);
    const y = a.get(`${id}|${host}`);
    if (!x?.chosen || !y?.chosen) { r.unavailable += 1; continue; }
    r.measured += 1;
    const want = key.get(id);
    if (x.chosen === want) r[y.chosen === want ? "retained" : "changed"] += 1;
    else r[y.chosen === want ? "gained" : "missed"] += 1;
  }
  return r;
}

test("the cases: four stable IDs, two per skill, prompts carry no answers, key gives one line each", () => {
  const prompts = input("prompts.json");
  const key = input("key.json");
  const ids = prompts.map((p) => p.id);
  assert.deepEqual(ids, ["m1-resume-01", "m1-resume-02", "m1-resume-03", "m1-resume-04"]);
  assert.deepEqual(key.map((k) => k.id), ids, "the key covers the same IDs");
  for (const p of prompts) {
    assert.deepEqual(Object.keys(p).sort(), ["id", "prompt"], `${p.id} holds only its text`);
    for (const s of SKILLS) assert.ok(!p.prompt.toLowerCase().includes(s), `${p.id} does not name ${s}`);
  }
  for (const s of SKILLS) assert.equal(key.filter((k) => k.expected === s).length, 2, `two cases for ${s}`);
  for (const k of key) assert.ok(k.why && !k.why.includes("\n"), `${k.id} has a one-line explanation`);
  for (const s of SKILLS) {
    const desc = readFileSync(join(REPO, ".agents/skills", s, "SKILL.md"), "utf8");
    assert.match(desc, new RegExp(`^name: ${s}$`, "m"), `${s} is an existing kit skill`);
  }
});

test("the sheets keep each host apart and the blank sheet pre-fills nothing", () => {
  const key = new Map(input("key.json").map((k) => [k.id, k.expected]));
  for (const name of ["blank.json", "before.json", "after.json"]) {
    const rows = input(name);
    assert.equal(rows.length, 8, `${name}: four cases on each of two hosts`);
    const pairs = new Set(rows.map((r) => `${r.id}|${r.host}`));
    assert.equal(pairs.size, 8, `${name}: no merged or repeated id and host`);
    for (const h of HOSTS) assert.equal(rows.filter((r) => r.host === h).length, 4, `${name}: four rows on ${h}`);
    for (const r of rows) assert.equal(r.expected, key.get(r.id), `${name}: ${r.id} copies the key`);
  }
  for (const r of input("blank.json")) assert.equal(r.chosen, "", `blank ${r.id} on ${r.host} is empty`);
  for (const r of input("before.json")) assert.equal(r.chosen, r.expected, "before: every choice is correct");
  const moved = input("after.json").filter((r) => r.chosen !== r.expected);
  assert.equal(moved.length, 1, "after: exactly one choice moved");
  assert.equal(moved[0].chosen, NEIGHBOUR[moved[0].expected], "it moved to its neighbour");
  const otherHost = HOSTS.find((h) => h !== moved[0].host);
  assert.ok(input("after.json").filter((r) => r.host === otherHost).every((r) => r.chosen === r.expected), "the other host is unchanged");
});

test("AC-3312-2: the completed sheets show seven retained and one changed", () => {
  const want = expected("before.json", "after.json");
  assert.deepEqual([want.measured, want.retained, want.changed, want.unavailable], [8, 7, 1, 0], "worked-out counts");
  const got = JSON.parse(run(["--json", file("before.json"), file("after.json")]));
  assert.deepEqual(got, want);
  const text = run([file("before.json"), file("after.json")]);
  assert.match(text, /^Retained: 7$/m);
  assert.match(text, /^Changed: 1$/m);
  assert.equal(text, readFileSync(join(REPO, DIR, "expected.md"), "utf8"), "expected.md is the current output");
});

test("AC-3312-2: blank sheets show eight unavailable and nothing measured", () => {
  const want = expected("blank.json", "blank.json");
  assert.deepEqual([want.measured, want.unavailable], [0, 8], "worked-out counts");
  const got = JSON.parse(run(["--json", file("blank.json"), file("blank.json")]));
  assert.deepEqual(got, want);
  const text = run([file("blank.json"), file("blank.json")]);
  assert.match(text, /^Unavailable \(no recorded choice on both sides\): 8$/m);
  assert.equal(text, readFileSync(join(REPO, DIR, "expected-blank.md"), "utf8"), "expected-blank.md is the current output");
});

test("the README's copyable commands are the ones the test runs", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  for (const [b, a] of [["before.json", "after.json"], ["blank.json", "blank.json"]]) {
    assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${file(b)} ${file(a)}`), `README runs ${b} vs ${a}`);
  }
});
