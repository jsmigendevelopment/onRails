// #3338 slice 2 (M1), AC-3338-2: WHEN the four cases are replayed on each host with one synthetic choice changed from
// correct to its neighbour on only one host THEN the paired report shows seven retained and one changed. Blank sheets
// show eight unavailable. Runs the real scripts/lean/trigger-pairs.mjs against scripts/lean/examples/m1-proof-manual/
// and checks its counts against a result worked out here from the sheets and the answer key, so a fixture that merges
// the two hosts or pre-fills a missing observation fails. Synthetic data, no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/trigger-pairs.mjs");
const DIR = "scripts/lean/examples/m1-proof-manual";
const PAIR = [`${DIR}/before.json`, `${DIR}/after.json`];
const BLANK = [`${DIR}/blank.json`, `${DIR}/blank.json`];
const HOSTS = ["claude", "codex"];
const SKILLS = ["test-by-hand-as-the-user", "diagnose"];

const input = (name) => JSON.parse(readFileSync(join(REPO, DIR, name), "utf8"));
const key = () => new Map(input("answer-key.json").cases.map((c) => [c.id, c.expected]));

/** The same command a maintainer copies from the README, run from the repo root. */
function run(args, extra = []) {
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent expected counts: pair the two sheets by id and host and judge each choice against the answer key. */
function expected(beforeName, afterName) {
  const answers = key();
  const rows = (name) => new Map(input(name).cases.map((c) => [`${c.id}|${c.host}`, c.chosen]));
  const [before, after] = [rows(beforeName), rows(afterName)];
  const r = { retained: 0, changed: 0, unavailable: 0 };
  for (const id of answers.keys()) {
    for (const host of HOSTS) {
      const [x, y] = [before.get(`${id}|${host}`), after.get(`${id}|${host}`)];
      if (!x || !y) r.unavailable += 1;
      else if (x === answers.get(id)) r[y === answers.get(id) ? "retained" : "changed"] += 1;
    }
  }
  return r;
}

test("the prompts carry no answers, and the key gives each stable ID one existing skill and a reason", () => {
  const prompts = input("prompts.json").cases;
  const answers = input("answer-key.json").cases;
  assert.deepEqual(prompts.map((c) => c.id), ["pm-01", "pm-02", "pm-03", "pm-04"]);
  assert.deepEqual(answers.map((c) => c.id), prompts.map((c) => c.id), "key and prompts list the same IDs");
  for (const p of prompts) {
    assert.deepEqual(Object.keys(p).sort(), ["id", "prompt"], `${p.id} holds only its ID and request`);
    for (const s of SKILLS) assert.ok(!p.prompt.includes(s), `${p.id} does not name a skill`);
  }
  for (const s of SKILLS) {
    assert.equal(answers.filter((c) => c.expected === s).length, 2, `two cases expect ${s}`);
    assert.ok(existsSync(join(REPO, ".agents/skills", s, "SKILL.md")), `${s} is an existing skill`);
  }
  for (const a of answers) assert.ok(a.why.trim() && !a.why.includes("\n"), `${a.id} has a one-line reason`);
});

test("every sheet keeps the two hosts apart, and the blank sheet pre-fills nothing", () => {
  const answers = key();
  for (const name of ["blank.json", "before.json", "after.json"]) {
    const cases = input(name).cases;
    assert.equal(cases.length, 8, `${name}: four cases on each of two hosts`);
    assert.equal(new Set(cases.map((c) => `${c.id}|${c.host}`)).size, 8, `${name}: no case and host repeats`);
    for (const h of HOSTS) assert.equal(cases.filter((c) => c.host === h).length, 4, `${name}: four rows on ${h}`);
    for (const c of cases) assert.equal(c.expected, answers.get(c.id), `${name}: ${c.id} copies the key`);
  }
  assert.ok(input("blank.json").cases.every((c) => c.chosen === ""), "blank: no choice is recorded");
  assert.ok(input("before.json").cases.every((c) => c.chosen === c.expected), "before: every choice is correct");
  const diff = input("after.json").cases.filter((c) => c.chosen !== c.expected);
  assert.deepEqual(diff.map((c) => [c.id, c.host]), [["pm-04", "codex"]], "after: exactly one choice moves, on one host");
  assert.ok(SKILLS.includes(diff[0].chosen) && diff[0].chosen !== diff[0].expected, "it moves to the neighbouring skill");
});

test("AC-3338-2: the paired report shows seven retained and one changed", () => {
  const want = expected("before.json", "after.json");
  assert.deepEqual(want, { retained: 7, changed: 1, unavailable: 0 }, "the worked result");
  const r = JSON.parse(run(PAIR, ["--json"]));
  assert.deepEqual(r, { measured: 8, retained: want.retained, changed: want.changed, gained: 0, missed: 0, unknown: 0, unavailable: 0 });
  const text = run(PAIR);
  assert.match(text, /^Retained: 7$/m);
  assert.match(text, /^Changed: 1$/m);
  assert.equal(text, readFileSync(join(REPO, DIR, "expected.txt"), "utf8"), "expected.txt is the current output");
});

test("AC-3338-2: blank sheets show eight unavailable", () => {
  const want = expected("blank.json", "blank.json");
  assert.deepEqual(want, { retained: 0, changed: 0, unavailable: 8 }, "the worked result");
  const r = JSON.parse(run(BLANK, ["--json"]));
  assert.deepEqual(r, { measured: 0, retained: 0, changed: 0, gained: 0, missed: 0, unknown: 0, unavailable: want.unavailable });
  assert.equal(run(BLANK), readFileSync(join(REPO, DIR, "expected-blank.txt"), "utf8"), "expected-blank.txt is the current output");
});

test("the README's copyable commands are the ones the test runs", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  for (const args of [PAIR, BLANK]) {
    assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${args.join(" ")}`), `README has ${args.join(" ")}`);
  }
});
