// #3336 slice 1 (M1), AC-3336-1: WHEN the four cases are replayed on each host with one synthetic choice changed from
// correct to its neighbour on only one host THEN the paired report shows seven retained and one changed; blank sheets
// show eight unavailable. Runs the real scripts/lean/trigger-pairs.mjs against scripts/lean/examples/m1-work-unit/ and
// checks its counts against an expected result worked out here from the sheets and the key, not by the tool.
// Synthetic data, no model call, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/trigger-pairs.mjs");
const DIR = "scripts/lean/examples/m1-work-unit";
const HOSTS = ["claude", "codex"];
const PAIR = ["build", "coordinate"];

const read = (name) => readFileSync(join(REPO, DIR, name), "utf8");
const sheet = (name) => JSON.parse(read(name)).cases;
const key = JSON.parse(read("key.json")).cases;

function run(args) {
  const out = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

const recorded = (v) => typeof v === "string" && v.trim() !== "";

/** Independent tally: each case ID on each host is its own pair, scored against key.json, never the sheet's copy. */
function tally(before, after) {
  const expected = new Map(key.map((c) => [c.id, c.expected]));
  const find = (rows, id, host) => rows.filter((r) => r.id === id && r.host === host);
  const out = { measured: 0, retained: 0, changed: 0, unavailable: 0 };
  for (const { id } of key) {
    for (const host of HOSTS) {
      const [b] = find(before, id, host);
      const [a] = find(after, id, host);
      if (!b || !a || !recorded(b.chosen) || !recorded(a.chosen)) {
        out.unavailable += 1;
        continue;
      }
      out.measured += 1;
      if (b.chosen === expected.get(id)) out[a.chosen === expected.get(id) ? "retained" : "changed"] += 1;
    }
  }
  return out;
}

test("the example is the case: four original prompts, a separate key, two per skill, every sheet keeps hosts apart", () => {
  const prompts = read("prompts.md");
  assert.deepEqual(key.map((c) => c.id), ["m1-unit-01", "m1-unit-02", "m1-unit-03", "m1-unit-04"]);
  for (const s of PAIR) assert.equal(key.filter((c) => c.expected === s).length, 2, `two cases for ${s}`);
  for (const c of key) {
    assert.ok(prompts.includes(`| ${c.id} |`), `${c.id} has a prompt`);
    assert.ok(recorded(c.why) && !c.why.includes("\n"), `${c.id} has a one-line reason`);
  }
  // The key stays out of the prompts: no expected skill name appears in the prompt table.
  const table = prompts.split("\n").filter((l) => l.startsWith("| m1-unit-")).join("\n");
  for (const s of PAIR) assert.doesNotMatch(table, new RegExp(`\\b${s}\\b`), `prompts never name ${s}`);
  for (const name of ["blank.json", "before.json", "after.json"]) {
    const rows = sheet(name);
    assert.equal(rows.length, key.length * HOSTS.length, `${name} has one row per case and host`);
    assert.equal(new Set(rows.map((r) => `${r.id}\0${r.host}`)).size, rows.length, `${name} never merges hosts`);
    for (const r of rows) assert.equal(r.expected, key.find((c) => c.id === r.id).expected, `${name} copies the key`);
  }
  assert.ok(sheet("blank.json").every((r) => !recorded(r.chosen)), "the blank sheet pre-fills no observation");
});

test("the after sheet moves exactly one choice to its neighbour, on one host only", () => {
  const before = sheet("before.json");
  const after = sheet("after.json");
  assert.ok(before.every((r) => r.chosen === r.expected), "before: every choice is correct");
  const moved = after.filter((r) => r.chosen !== before.find((b) => b.id === r.id && b.host === r.host).chosen);
  assert.equal(moved.length, 1);
  const [m] = moved;
  assert.equal(m.chosen, PAIR.find((s) => s !== m.expected), "moved to the neighbour skill");
  const other = after.filter((r) => r.host !== m.host);
  assert.ok(other.every((r) => r.chosen === r.expected), "the other host is unchanged");
});

test("AC-3336-1: the paired report shows seven retained and one changed", () => {
  const expected = tally(sheet("before.json"), sheet("after.json"));
  assert.deepEqual(expected, { measured: 8, retained: 7, changed: 1, unavailable: 0 }, "hand count agrees with the README");
  const got = JSON.parse(run(["--json", `${DIR}/before.json`, `${DIR}/after.json`]));
  assert.deepEqual(got, { ...expected, gained: 0, missed: 0, unknown: 0 });
  const text = run([`${DIR}/before.json`, `${DIR}/after.json`]);
  assert.match(text, /^Retained: 7$/m);
  assert.match(text, /^Changed: 1$/m);
  assert.doesNotMatch(text, /m1-unit|claude|codex|ticket|queue/, "counts only");
  assert.equal(text, read("expected.txt"), "expected.txt is the current output");
});

test("AC-3336-1: blank sheets show eight unavailable and score nothing", () => {
  const blank = sheet("blank.json");
  assert.deepEqual(tally(blank, blank), { measured: 0, retained: 0, changed: 0, unavailable: 8 });
  const got = JSON.parse(run(["--json", `${DIR}/blank.json`, `${DIR}/blank.json`]));
  assert.deepEqual(got, { measured: 0, retained: 0, changed: 0, gained: 0, missed: 0, unknown: 0, unavailable: 8 });
  // A blank sheet against a completed one still scores nothing: an empty row is never filled in from the other side.
  assert.equal(JSON.parse(run(["--json", `${DIR}/blank.json`, `${DIR}/after.json`])).unavailable, 8);
  assert.equal(run([`${DIR}/blank.json`, `${DIR}/blank.json`]), read("expected-blank.txt"));
});

test("the README's copyable commands are the ones the tests run", () => {
  const readme = read("README.md");
  assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${DIR}/before.json ${DIR}/after.json`));
  assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${DIR}/blank.json ${DIR}/blank.json`));
});
