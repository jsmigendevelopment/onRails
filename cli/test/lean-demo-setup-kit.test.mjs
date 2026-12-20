// #3337 slice 1 (M1), AC-3337-1: WHEN the four update-versus-dependencies cases are replayed on each host with one
// synthetic choice changed from correct to its neighbour on only one host THEN the paired report shows seven retained
// and one changed, and blank sheets show eight unavailable. Runs the real scripts/lean/trigger-pairs.mjs against the
// synthetic example in scripts/lean/examples/m1-setup-kit/ and checks its counts against an expected result worked out
// here from the answer key and the sheets, so a fixture that merges the hosts or pre-fills a blank row cannot pass.
// Synthetic data, no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/trigger-pairs.mjs");
const DIR = "scripts/lean/examples/m1-setup-kit";
const PAIRED = [`${DIR}/before.json`, `${DIR}/after.json`];
const BLANK = [`${DIR}/blank.json`, `${DIR}/blank.json`];
const HOSTS = ["claude", "codex"];
const SKILLS = ["update", "dependencies"];

const input = (name) => JSON.parse(readFileSync(join(REPO, DIR, name), "utf8"));
const filled = (v) => typeof v === "string" && v.trim() !== "";

/** The same command a maintainer copies from the README, run from the repo root. */
function run(args, extra = []) {
  const out = spawnSync(process.execPath, [SCRIPT, ...extra, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent expected result: score each case and host from the answer key, never from the sheets' own `expected`. */
function expected(beforeName, afterName) {
  const key = new Map(input("answer-key.json").cases.map((c) => [c.id, c.expected]));
  const row = (sheet, id, host) => input(sheet).cases.find((c) => c.id === id && c.host === host);
  const r = { retained: 0, changed: 0, unavailable: 0, changedPairs: [] };
  for (const host of HOSTS) {
    for (const [id, want] of key) {
      const [b, a] = [row(beforeName, id, host)?.chosen, row(afterName, id, host)?.chosen];
      if (!filled(b) || !filled(a)) r.unavailable += 1;
      else if (b === want && a === want) r.retained += 1;
      else if (b === want) { r.changed += 1; r.changedPairs.push(`${id}@${host}:${a}`); }
    }
  }
  return r;
}

test("the cases: four original requests, two per skill, answer key kept apart from the prompts", () => {
  const prompts = input("prompts.json").cases;
  const key = input("answer-key.json").cases;
  assert.deepEqual(prompts.map((c) => c.id), ["kit-1", "kit-2", "kit-3", "kit-4"]);
  assert.deepEqual(key.map((c) => c.id), prompts.map((c) => c.id), "the key covers the same stable IDs");
  for (const c of prompts) assert.deepEqual(Object.keys(c), ["id", "prompt"], `${c.id} prompt carries no answer`);
  for (const s of SKILLS) assert.equal(key.filter((c) => c.expected === s).length, 2, `two cases for ${s}`);
  for (const c of key) {
    assert.ok(filled(c.why) && !c.why.includes("\n"), `${c.id} has a one-line explanation`);
    assert.ok(existsSync(join(REPO, ".agents/skills", c.expected, "SKILL.md")), `${c.expected} is an existing skill`);
  }
});

test("the sheets: one row per case and host, blank rows empty, one neighbour choice on one host only", () => {
  const key = input("answer-key.json").cases;
  for (const name of ["blank.json", "before.json", "after.json"]) {
    const rows = input(name).cases;
    assert.equal(rows.length, key.length * HOSTS.length, `${name} keeps the hosts apart`);
    for (const host of HOSTS) {
      for (const c of key) {
        const hits = rows.filter((r) => r.id === c.id && r.host === host);
        assert.equal(hits.length, 1, `${name} has ${c.id} on ${host} once`);
        assert.equal(hits[0].expected, c.expected, `${name} copies the key for ${c.id}`);
      }
    }
  }
  assert.ok(input("blank.json").cases.every((r) => !filled(r.chosen)), "blank sheet records no choice");
  // kit-3 expects dependencies; its only change is to the neighbour, update, on Codex alone.
  assert.deepEqual(expected("before.json", "after.json").changedPairs, ["kit-3@codex:update"]);
});

test("AC-3337-1: --json on the completed sheets shows seven retained and one changed", () => {
  const result = JSON.parse(run(PAIRED, ["--json"]));
  const want = expected("before.json", "after.json");
  assert.deepEqual([want.retained, want.changed, want.unavailable], [7, 1, 0]);
  assert.deepEqual(result, {
    measured: want.retained + want.changed, retained: want.retained, changed: want.changed,
    gained: 0, missed: 0, unknown: 0, unavailable: want.unavailable,
  });
});

test("AC-3337-1: blank sheets show eight unavailable and nothing measured", () => {
  const result = JSON.parse(run(BLANK, ["--json"]));
  const want = expected("blank.json", "blank.json");
  assert.equal(want.unavailable, 8);
  assert.deepEqual(result, { measured: 0, retained: 0, changed: 0, gained: 0, missed: 0, unknown: 0, unavailable: want.unavailable });
});

test("AC-3337-1: the Markdown reports match the worked results in the folder", () => {
  const paired = run(PAIRED);
  assert.match(paired, /^Retained: 7$/m);
  assert.match(paired, /^Changed: 1$/m);
  assert.match(paired, /^Unavailable \(no recorded choice on both sides\): 0$/m);
  assert.equal(paired, readFileSync(join(REPO, DIR, "expected.md"), "utf8"), "expected.md is the current output");
  const blank = run(BLANK);
  assert.match(blank, /^Unavailable \(no recorded choice on both sides\): 8$/m);
  assert.equal(blank, readFileSync(join(REPO, DIR, "expected-blank.md"), "utf8"), "expected-blank.md is the current output");
});

test("the README's copyable commands are the ones the test runs", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  for (const args of [PAIRED, BLANK]) {
    assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${args.join(" ")}`), "README command matches");
  }
});
