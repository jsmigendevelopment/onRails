// #3336 slice 3: the offline m1-work-review example, run through the real trigger-pairs.mjs CLI. The expected counts
// are worked out here from the answer key and the sheets with this file's own reading of the rule, not the tool's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/trigger-pairs.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../../scripts/lean/examples/m1-work-review/", import.meta.url));
const REL = "scripts/lean/examples/m1-work-review";
const file = (n) => join(DIR, n);
const json = (n) => JSON.parse(readFileSync(file(n), "utf8"));
const KEY = json("answer-key.json").cases;
const SHEETS = { blank: json("blank-sheet.json").cases, before: json("before.json").cases, after: json("after.json").cases };
const HOSTS = ["claude", "codex"];

const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });

// Independent tally: rows pair only on the same case ID and the same host. A pair counts when both sides recorded a
// choice; it is retained when both picked the key's skill, changed when only the before side did.
function tally(before, after) {
  const want = new Map(KEY.map((k) => [k.id, k.expected]));
  const at = (rows, id, host) => rows.find((r) => r.id === id && r.host === host)?.chosen || "";
  const out = { measured: 0, retained: 0, changed: 0, unavailable: 0 };
  for (const host of HOSTS) {
    for (const [id, expected] of want) {
      const b = at(before, id, host);
      const a = at(after, id, host);
      if (!b || !a) {
        out.unavailable += 1;
        continue;
      }
      out.measured += 1;
      if (b === expected && a === expected) out.retained += 1;
      else if (b === expected) out.changed += 1;
    }
  }
  return out;
}

const counts = ({ measured, retained, changed, unavailable }) => ({ measured, retained, changed, unavailable });

test("AC-3336-3: the four cases split two to pr-review and two to build, and the prompts never show the key", () => {
  assert.deepEqual(KEY.map((k) => k.id), ["wr-01", "wr-02", "wr-03", "wr-04"]);
  assert.equal(KEY.filter((k) => k.expected === "pr-review").length, 2);
  assert.equal(KEY.filter((k) => k.expected === "build").length, 2);
  for (const k of KEY) assert.ok(k.why && !k.why.includes("\n"), `${k.id} has a one-line reason`);
  const prompts = readFileSync(file("prompts.md"), "utf8");
  for (const k of KEY) assert.ok(prompts.includes(`| ${k.id} |`), `prompts.md lists ${k.id}`);
  for (const word of ["pr-review", "build", "expected"]) assert.ok(!prompts.includes(word), `prompts.md never says ${word}`);
  for (const k of KEY) assert.ok(!prompts.includes(k.why), "no reason from the key is in the prompts");
});

test("AC-3336-3: every sheet keeps the two hosts apart, one row per case on each, matching the key", () => {
  for (const [name, rows] of Object.entries(SHEETS)) {
    assert.equal(rows.length, 8, `${name} has eight rows`);
    assert.equal(new Set(rows.map((r) => `${r.id}/${r.host}`)).size, 8, `${name} repeats no case and host`);
    for (const host of HOSTS) assert.equal(rows.filter((r) => r.host === host).length, 4, `${name} has four ${host} rows`);
    for (const r of rows) assert.equal(r.expected, KEY.find((k) => k.id === r.id).expected, `${name} ${r.id} matches the key`);
  }
  assert.ok(SHEETS.blank.every((r) => r.chosen === ""), "the blank sheet pre-fills no choice");
  const moved = SHEETS.after.filter((r, i) => r.chosen !== SHEETS.before[i].chosen);
  assert.equal(moved.length, 1, "exactly one choice moves");
  assert.equal(moved[0].host, "codex");
  assert.equal(moved[0].chosen, moved[0].expected === "build" ? "pr-review" : "build", "it moves to its neighbour");
});

test("AC-3336-3: one changed choice on one host gives seven retained and one changed", () => {
  const expected = { measured: 8, retained: 7, changed: 1, unavailable: 0 };
  assert.deepEqual(tally(SHEETS.before, SHEETS.after), expected, "the hand count agrees with the stated result");
  const res = cli("--json", file("before.json"), file("after.json"));
  assert.equal(res.status, 0, res.stderr);
  const got = JSON.parse(res.stdout);
  assert.deepEqual(counts(got), expected);
  assert.equal(got.unknown, 0);
});

test("AC-3336-3: blank sheets show eight unavailable and nothing measured", () => {
  const expected = { measured: 0, retained: 0, changed: 0, unavailable: 8 };
  assert.deepEqual(tally(SHEETS.blank, SHEETS.blank), expected);
  const res = cli("--json", file("blank-sheet.json"), file("blank-sheet.json"));
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(counts(JSON.parse(res.stdout)), expected);
});

test("AC-3336-3: the folder's worked results are the CLI's text output, and the README's commands are the ones run", () => {
  const readme = readFileSync(file("README.md"), "utf8");
  for (const [args, out] of [[["before.json", "after.json"], "expected.txt"], [["blank-sheet.json", "blank-sheet.json"], "expected-blank.txt"]]) {
    const res = cli(...args.map(file));
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, readFileSync(file(out), "utf8"));
    assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${args.map((a) => `${REL}/${a}`).join(" ")}`));
  }
  for (const line of readFileSync(file("expected.txt"), "utf8").trimEnd().split("\n")) assert.ok(readme.includes(line), `README shows: ${line}`);
});
