// #3336 slice 4: the offline m1-work-brief example (filing tickets with `issues` versus dispatching them with
// `coordinate`), run through the real trigger-pairs.mjs CLI. The expected counts are worked out here from the answer
// key and the sheets with this file's own pairing, not the tool's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/trigger-pairs.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../../scripts/lean/examples/m1-work-brief/", import.meta.url));
const REL = "scripts/lean/examples/m1-work-brief";
const BEFORE = join(DIR, "worked/before.json");
const AFTER = join(DIR, "worked/after.json");
const BLANK = join(DIR, "sheets/blank.json");
const HOSTS = ["claude", "codex"];

const load = (p) => JSON.parse(readFileSync(p, "utf8")).cases;
const key = load(join(DIR, "key.json"));
const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

// Independent tally: the answer is the key's, each row pairs only with the same id on the same host, and a row
// counts only when both sheets record a choice.
function tally(before, after) {
  const answer = new Map(key.map((k) => [k.id, k.expected]));
  const out = { measured: 0, retained: 0, changed: 0, unavailable: 0 };
  for (const id of answer.keys()) {
    for (const host of HOSTS) {
      const x = before.find((c) => c.id === id && c.host === host)?.chosen;
      const y = after.find((c) => c.id === id && c.host === host)?.chosen;
      if (!x || !y) { out.unavailable += 1; continue; }
      out.measured += 1;
      if (x === answer.get(id)) out[y === answer.get(id) ? "retained" : "changed"] += 1;
    }
  }
  return out;
}

const counts = ({ measured, retained, changed, unavailable }) => ({ measured, retained, changed, unavailable });

test("AC-3336-4: the four cases split two to issues and two to coordinate, with stable IDs, reasons and a separate key", () => {
  assert.deepEqual(key.map((k) => k.id), ["wb-01", "wb-02", "wb-03", "wb-04"]);
  assert.equal(key.filter((k) => k.expected === "issues").length, 2);
  assert.equal(key.filter((k) => k.expected === "coordinate").length, 2);
  for (const k of key) assert.ok(k.why.trim() && !k.why.includes("\n"), `${k.id} has a one-line reason`);
  const prompts = readFileSync(join(DIR, "prompts.md"), "utf8");
  for (const k of key) assert.match(prompts, new RegExp(`^\\| ${k.id} \\| \\S`, "m"), `${k.id} has a prompt`);
  const rows = prompts.split("\n").filter((l) => /^\| wb-0\d /.test(l)).join("\n");
  assert.doesNotMatch(rows, /\b(issues|coordinate)\b/i, "the prompts never name the answer");
});

test("AC-3336-4: one choice changed to its neighbour on one host only gives seven retained and one changed", () => {
  const before = load(BEFORE);
  const after = load(AFTER);
  // Eight rows per sheet, four ids times two hosts: a fixture that merged the hosts would hold four.
  for (const sheet of [before, after]) {
    assert.equal(new Set(sheet.map((c) => `${c.id} ${c.host}`)).size, 8);
    assert.deepEqual([...new Set(sheet.map((c) => c.host))].sort(), HOSTS);
    for (const c of sheet) assert.equal(c.expected, key.find((k) => k.id === c.id).expected, "sheets carry the key's answer");
  }
  const diffs = after.filter((c, i) => c.chosen !== before[i].chosen);
  assert.equal(diffs.length, 1, "exactly one row differs");
  const other = after.find((c) => c.id === diffs[0].id && c.host !== diffs[0].host);
  assert.equal(other.chosen, other.expected, "the same case on the other host is unchanged");
  assert.deepEqual(new Set([diffs[0].chosen, diffs[0].expected]), new Set(["issues", "coordinate"]), "changed to its neighbour");

  const expected = { measured: 8, retained: 7, changed: 1, unavailable: 0 };
  assert.deepEqual(tally(before, after), expected, "the hand count agrees with the stated result");

  const res = cli("--json", BEFORE, AFTER);
  assert.equal(res.status, 0, res.stderr);
  const got = JSON.parse(res.stdout);
  assert.deepEqual(counts(got), expected);
  assert.equal(got.gained + got.missed + got.unknown, 0);
});

test("AC-3336-4: blank sheets show eight unavailable and nothing measured", () => {
  const blank = load(BLANK);
  assert.equal(blank.length, 8);
  assert.ok(blank.every((c) => c.chosen === null), "no observation is pre-filled");
  const expected = { measured: 0, retained: 0, changed: 0, unavailable: 8 };
  assert.deepEqual(tally(blank, blank), expected);
  const res = cli("--json", BLANK, BLANK);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(counts(JSON.parse(res.stdout)), expected);
  // A blank after-sheet against a completed before-sheet is also all unavailable: missing is never a match.
  const half = cli("--json", BEFORE, BLANK);
  assert.deepEqual(counts(JSON.parse(half.stdout)), expected);
});

test("AC-3336-4: the folder's worked results are the CLI's text output, and the README's commands are the ones run", () => {
  const res = cli(BEFORE, AFTER);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, readFileSync(join(DIR, "expected.txt"), "utf8"));
  const blank = cli(BLANK, BLANK);
  assert.equal(blank.stdout, readFileSync(join(DIR, "expected-blank.txt"), "utf8"));
  const readme = readFileSync(join(DIR, "README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${REL}/worked/before.json ${REL}/worked/after.json`));
  assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${REL}/sheets/blank.json ${REL}/sheets/blank.json`));
  for (const line of res.stdout.trimEnd().split("\n").filter(Boolean)) assert.ok(readme.includes(line), `README shows: ${line}`);
});
