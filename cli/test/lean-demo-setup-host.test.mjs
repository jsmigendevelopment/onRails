// #3337 slice 2 (M1), AC-3337-2: WHEN the four cases are replayed on each host with one synthetic choice changed from
// correct to its neighbour on only one host THEN the paired report shows seven retained and one changed. Blank sheets
// show eight unavailable. Runs the real scripts/lean/trigger-pairs.mjs against the synthetic example in
// scripts/lean/examples/m1-setup-host/ and checks its counts against an expected result worked out here from the
// answer key and the sheets, so a fixture that merges the hosts or pre-fills a choice cannot pass. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/trigger-pairs.mjs");
const DIR = "scripts/lean/examples/m1-setup-host";
const HOSTS = ["claude", "codex"];
const SKILLS = ["stack-tanstack-start", "stack-monorepo-expo"];
const NEIGHBOUR = { "stack-tanstack-start": "stack-monorepo-expo", "stack-monorepo-expo": "stack-tanstack-start" };

const text = (name) => readFileSync(join(REPO, DIR, name), "utf8");
const sheet = (name) => JSON.parse(text(name)).cases;
const key = () => JSON.parse(text("answer-key.json")).cases;

/** The same command a maintainer copies from the README, run from the repo root. */
function run(files, extra = []) {
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...files.map((f) => `${DIR}/${f}`)], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent expected result: score each id and host against the answer key, never trusting the sheets' own field. */
function expected(a, b) {
  const answer = new Map(key().map((c) => [c.id, c.expected]));
  const pick = (rows) => new Map(rows.map((r) => [`${r.id}|${r.host}`, r.chosen]));
  const [x, y] = [pick(sheet(a)), pick(sheet(b))];
  const r = { measured: 0, retained: 0, changed: 0, unavailable: 0 };
  for (const id of answer.keys()) for (const host of HOSTS) {
    const [before, after] = [x.get(`${id}|${host}`), y.get(`${id}|${host}`)];
    if (!before || !after) { r.unavailable += 1; continue; }
    r.measured += 1;
    if (before === answer.get(id)) r[after === answer.get(id) ? "retained" : "changed"] += 1;
  }
  return r;
}

test("the answer key assigns two cases to each skill, with stable IDs and a one-line reason, apart from the prompts", () => {
  const cases = key();
  assert.deepEqual(cases.map((c) => c.id), ["setup-host-01", "setup-host-02", "setup-host-03", "setup-host-04"]);
  for (const s of SKILLS) assert.equal(cases.filter((c) => c.expected === s).length, 2, `${s} has two cases`);
  for (const c of cases) assert.ok(c.why && !c.why.includes("\n"), `${c.id} has a one-line reason`);
  const prompts = text("prompts.md");
  for (const c of cases) assert.ok(prompts.includes(`| ${c.id} |`), `${c.id} is in prompts.md`);
  for (const s of SKILLS) assert.ok(!prompts.includes(s), "prompts.md does not name the answers");
});

test("each sheet keeps the hosts apart: every case once per host, the key's skill on every row", () => {
  const answer = new Map(key().map((c) => [c.id, c.expected]));
  for (const name of ["blank.json", "first.json", "second.json"]) {
    const rows = sheet(name);
    assert.equal(rows.length, answer.size * HOSTS.length, `${name} has one row per case and host`);
    assert.equal(new Set(rows.map((r) => `${r.id}|${r.host}`)).size, rows.length, `${name} repeats no case and host`);
    for (const r of rows) {
      assert.ok(HOSTS.includes(r.host), `${name} names only the two hosts`);
      assert.equal(r.expected, answer.get(r.id), `${name} agrees with the answer key`);
    }
  }
  assert.ok(sheet("blank.json").every((r) => r.chosen === null), "the blank sheet has no pre-filled choice");
});

test("the second sheet differs from the first in one choice, on one host, moved to its neighbour", () => {
  const [first, second] = [sheet("first.json"), sheet("second.json")];
  assert.ok(first.every((r) => r.chosen === r.expected), "first sheet: every choice correct");
  const diff = second.filter((r, i) => r.chosen !== first[i].chosen);
  assert.equal(diff.length, 1);
  assert.equal(diff[0].chosen, NEIGHBOUR[diff[0].expected]);
  const same = second.find((r) => r.id === diff[0].id && r.host !== diff[0].host);
  assert.equal(same.chosen, same.expected, "the same case on the other host stays correct");
});

test("AC-3337-2: --json shows seven retained and one changed across both hosts", () => {
  const r = JSON.parse(run(["first.json", "second.json"], ["--json"]));
  const want = expected("first.json", "second.json");
  assert.deepEqual(want, { measured: 8, retained: 7, changed: 1, unavailable: 0 });
  assert.deepEqual(r, { ...want, gained: 0, missed: 0, unknown: 0 });
});

test("AC-3337-2: blank sheets show eight unavailable and nothing measured", () => {
  const r = JSON.parse(run(["blank.json", "blank.json"], ["--json"]));
  const want = expected("blank.json", "blank.json");
  assert.deepEqual(want, { measured: 0, retained: 0, changed: 0, unavailable: 8 });
  assert.deepEqual(r, { ...want, gained: 0, missed: 0, unknown: 0 });
});

test("AC-3337-2: the text reports match the worked results in the folder and print no case text", () => {
  const out = run(["first.json", "second.json"]);
  assert.match(out, /^Retained: 7$/m);
  assert.match(out, /^Changed: 1$/m);
  assert.equal(out, text("expected.md"), "expected.md is the current output");
  const blank = run(["blank.json", "blank.json"]);
  assert.match(blank, /^Unavailable \(no recorded choice on both sides\): 8$/m);
  assert.equal(blank, text("expected-blank.md"), "expected-blank.md is the current output");
  assert.doesNotMatch(out + blank, /setup-host-|codex|claude/);
});

test("the README's copyable commands are the ones the test runs", () => {
  const readme = text("README.md");
  for (const [a, b] of [["first.json", "second.json"], ["blank.json", "blank.json"]]) {
    assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${DIR}/${a} ${DIR}/${b}`), `README runs ${a} and ${b}`);
  }
});
