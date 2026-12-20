// #3338 slice 3 (M1): an offline example that checks requests about recurring delivery delays still go to `retro` and
// requests about one slow check still go to `diagnose`. The example in scripts/lean/examples/m1-proof-history/ holds four
// synthetic requests, a separate answer key, a blank choice sheet for both hosts and two worked sheets. It is scored with
// the existing scripts/lean/trigger-pairs.mjs, unchanged. The expected counts below are written here, independent of the
// example's own files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const EXAMPLE = join(REPO, "scripts/lean/examples/m1-proof-history");
const CLI = join(REPO, "scripts/lean/trigger-pairs.mjs");
const HOSTS = ["claude-code", "codex"];
const SKILLS = ["retro", "diagnose"];
// The answer key, stated here on its own: two cases per skill.
const KEY = { "hist-01": "retro", "hist-02": "diagnose", "hist-03": "retro", "hist-04": "diagnose" };
const NEIGHBOUR = { retro: "diagnose", diagnose: "retro" };

const json = (name) => JSON.parse(readFileSync(join(EXAMPLE, name), "utf8"));
const file = (name) => join(EXAMPLE, name);

function run(before, after, extra = []) {
  return spawnSync(process.execPath, [CLI, ...extra, before, after], { cwd: REPO, encoding: "utf8", env: safeEnv() });
}

function score(before, after) {
  const out = run(before, after, ["--json"]);
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

function sheetFile(rows) {
  const path = join(tmp("onrails-proof-history-"), "sheet.json");
  writeFileSync(path, JSON.stringify(rows));
  return path;
}

/** A sheet filled from the test's own key: every host picks the expected skill. */
const correct = () => HOSTS.flatMap((host) => Object.entries(KEY).map(([id, skill]) => ({ id, host, expected: skill, chosen: skill })));

test("AC-3338-3: the prompts, answer key and blank sheet are separate, stable and cover both hosts", () => {
  const prompts = json("prompts.json").cases;
  const key = json("answer-key.json").cases;
  assert.deepEqual(prompts.map((c) => c.id), Object.keys(KEY), "four prompts with stable IDs");
  assert.deepEqual(Object.fromEntries(key.map((c) => [c.id, c.expected])), KEY, "the answer key matches the independent key");
  for (const c of key) assert.ok(typeof c.why === "string" && c.why.length > 0 && !c.why.includes("\n"), `${c.id} has a one-line reason`);
  for (const c of prompts) {
    assert.deepEqual(Object.keys(c).sort(), ["id", "request"], `${c.id}: a prompt holds only its ID and request`);
    for (const s of SKILLS) assert.doesNotMatch(c.request, new RegExp(`\\b${s}\\b`, "i"), `${c.id}: the request does not name ${s}`);
  }
  for (const s of SKILLS) {
    assert.equal(Object.values(KEY).filter((v) => v === s).length, 2, `two cases go to ${s}`);
    assert.match(readFileSync(join(REPO, ".agents/skills", s, "SKILL.md"), "utf8"), /^description: /m, `${s} is a kit skill with a description`);
  }

  const blank = json("sheet-blank.json");
  assert.equal(blank.length, 8, "the blank sheet has one row per case and host");
  assert.deepEqual([...new Set(blank.map((r) => r.host))].sort(), HOSTS, "both hosts are on the sheet, kept apart");
  assert.equal(new Set(blank.map((r) => `${r.id}|${r.host}`)).size, 8, "no case and host repeats, so hosts are not merged");
  for (const r of blank) {
    assert.equal(r.chosen, "", `${r.id} on ${r.host}: no observation is pre-filled`);
    assert.equal(r.expected, KEY[r.id], `${r.id} on ${r.host}: the sheet's expected skill follows the key`);
  }
});

test("AC-3338-3: WHEN one choice on one host moves to its neighbour THEN the real CLI reports seven retained and one changed", () => {
  for (const host of HOSTS) {
    for (const id of Object.keys(KEY)) {
      const before = correct();
      const after = correct().map((r) => (r.id === id && r.host === host ? { ...r, chosen: NEIGHBOUR[r.chosen] } : r));
      const r = score(sheetFile(before), sheetFile(after));
      assert.deepEqual(r, { measured: 8, retained: 7, changed: 1, gained: 0, missed: 0, unknown: 0, unavailable: 0 }, `${id} on ${host}`);
    }
  }
});

test("AC-3338-3: the worked sheets in the example give seven retained and one changed, as expected.md says", () => {
  const before = json("before.json");
  const after = json("after.json");
  const diff = after.filter((r, i) => r.chosen !== before[i].chosen);
  assert.equal(diff.length, 1, "exactly one choice differs between the worked sheets");
  assert.equal(diff[0].chosen, NEIGHBOUR[KEY[diff[0].id]], "the changed choice is the neighbour skill");
  for (const r of before) assert.equal(r.chosen, KEY[r.id], `${r.id} on ${r.host}: the before sheet is all correct`);

  assert.deepEqual(score(file("before.json"), file("after.json")),
    { measured: 8, retained: 7, changed: 1, gained: 0, missed: 0, unknown: 0, unavailable: 0 });
  const text = run(file("before.json"), file("after.json"));
  assert.equal(text.status, 0, text.stderr);
  const expected = readFileSync(file("expected.md"), "utf8");
  assert.ok(expected.includes(text.stdout.trimEnd()), "expected.md holds the command's exact output");
  assert.match(text.stdout, /^Retained: 7$/m);
  assert.match(text.stdout, /^Changed: 1$/m);
});

test("AC-3338-3: WHEN both sheets are blank THEN all eight pairs are unavailable", () => {
  assert.deepEqual(score(file("sheet-blank.json"), file("sheet-blank.json")),
    { measured: 0, retained: 0, changed: 0, gained: 0, missed: 0, unknown: 0, unavailable: 8 });
  const text = run(file("sheet-blank.json"), file("sheet-blank.json"));
  assert.ok(readFileSync(file("expected.md"), "utf8").includes(text.stdout.trimEnd()), "expected.md holds the blank output");
  assert.match(text.stdout, /^Unavailable \(no recorded choice on both sides\): 8$/m);
});

test("AC-3338-3 catches: a sheet that merges the two hosts or pre-fills a missing observation", () => {
  // Hosts merged into one name: the same case and host appears twice, and the CLI refuses the sheet.
  const merged = sheetFile(correct().map((r) => ({ ...r, host: "any" })));
  const out = run(merged, merged);
  assert.equal(out.status, 2, "a merged-host sheet is an input error");
  assert.match(out.stderr, /repeats a case id and host/);
  // Hosts merged by dropping one: four pairs are measured, four are unavailable, so the eight-pair report breaks.
  const oneHost = sheetFile(correct().filter((r) => r.host === HOSTS[0]));
  assert.equal(score(oneHost, sheetFile(correct())).unavailable, 4);
  // A pre-filled observation on the blank sheet would be scored instead of staying unavailable.
  const prefilled = sheetFile(json("sheet-blank.json").map((r, i) => (i === 0 ? { ...r, chosen: r.expected } : r)));
  const r = score(prefilled, prefilled);
  assert.equal(r.unavailable, 7);
  assert.notEqual(r.unavailable, 8, "a pre-filled sheet no longer shows eight unavailable");
});
