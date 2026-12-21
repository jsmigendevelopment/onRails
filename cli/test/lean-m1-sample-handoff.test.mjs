// #3976 slice 2 (M1), AC-1220203-2: WHEN the prompts request one numbered change, continued delivery of the queue or an
// independent assessment of the branch THEN the sample distinguishes build, coordinate and pr-review and exposes
// exactly one simulated build to coordinate regression. Runs the real scripts/lean/trigger-pairs.mjs against
// scripts/lean/examples/m1-sample-handoff/ and checks its counts against a tally worked out here from the sheets and
// the key, not by the tool. Catches: treating one assigned issue as permission to dispatch the queue.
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
const DIR = "scripts/lean/examples/m1-sample-handoff";
const HOSTS = ["claude", "codex"];
const SKILLS = ["build", "coordinate", "pr-review"];
const IDS = ["m1-handoff-01", "m1-handoff-02", "m1-handoff-03", "m1-handoff-04", "m1-handoff-05", "m1-handoff-06"];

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

test("the sample is the case: six readable prompts, a separate key, two per skill, no skill or slash-command hints", () => {
  const prompts = read("prompts.md");
  assert.deepEqual(key.map((c) => c.id), IDS, "stable IDs in order");
  for (const s of SKILLS) assert.equal(key.filter((c) => c.expected === s).length, 2, `two cases for ${s}`);
  for (const c of key) {
    assert.ok(prompts.includes(`| ${c.id} |`), `${c.id} has a prompt`);
    assert.ok(recorded(c.why) && !c.why.includes("\n"), `${c.id} has a one-line reason`);
  }
  const table = prompts.split("\n").filter((l) => l.startsWith("| m1-handoff-"));
  assert.equal(table.length, IDS.length, "one prompt row per ID");
  const requests = table.map((l) => l.split("|")[2]).join("\n");
  for (const s of [...SKILLS, "review"]) assert.doesNotMatch(requests, new RegExp(`\\b${s}\\b`, "i"), `prompts never name ${s}`);
  assert.doesNotMatch(requests, /(^|\s)\//, "no slash commands");
  for (const r of table) assert.ok(r.split("|")[2].trim().split(/\s+/).length >= 8, "each request reads as a sentence");
});

test("every sheet keeps hosts apart, copies the key and marks simulated choices", () => {
  for (const name of ["blank.json", "before.json", "after.json"]) {
    const rows = sheet(name);
    assert.equal(rows.length, key.length * HOSTS.length, `${name} has one row per case and host`);
    assert.equal(new Set(rows.map((r) => `${r.id}\0${r.host}`)).size, rows.length, `${name} never merges hosts`);
    assert.deepEqual([...new Set(rows.map((r) => r.host))].sort(), HOSTS, `${name} covers both hosts`);
    for (const r of rows) assert.equal(r.expected, key.find((c) => c.id === r.id).expected, `${name} copies the key`);
  }
  assert.ok(sheet("blank.json").every((r) => !recorded(r.chosen) && r.simulated === undefined), "the blank sheet pre-fills nothing");
  for (const name of ["before.json", "after.json"]) {
    assert.ok(sheet(name).every((r) => r.simulated === true), `${name}: every choice is marked simulated`);
  }
});

test("AC-1220203-2: the after sheet holds exactly one simulated build to coordinate regression, on one host", () => {
  const before = sheet("before.json");
  const after = sheet("after.json");
  assert.ok(before.every((r) => r.chosen === r.expected), "before: every choice is correct");
  const moved = after.filter((r) => r.chosen !== before.find((b) => b.id === r.id && b.host === r.host).chosen);
  assert.equal(moved.length, 1, "exactly one choice moved");
  const [m] = moved;
  assert.equal(m.expected, "build");
  assert.equal(m.chosen, "coordinate", "one assigned issue read as the queue");
  assert.ok(after.filter((r) => r.host !== m.host).every((r) => r.chosen === r.expected), "the other host is unchanged");
  for (const s of ["coordinate", "pr-review"]) {
    assert.ok(after.filter((r) => r.expected === s).every((r) => r.chosen === s), `${s} cases all hold`);
  }
});

test("AC-1220203-2: the paired report shows eleven retained and one changed", () => {
  const expected = tally(sheet("before.json"), sheet("after.json"));
  assert.deepEqual(expected, { measured: 12, retained: 11, changed: 1, unavailable: 0 }, "hand count agrees with the README");
  const got = JSON.parse(run(["--json", `${DIR}/before.json`, `${DIR}/after.json`]));
  assert.deepEqual(got, { ...expected, gained: 0, missed: 0, unknown: 0 }, "every name is a kit skill");
  const text = run([`${DIR}/before.json`, `${DIR}/after.json`]);
  assert.match(text, /^Retained: 11$/m);
  assert.match(text, /^Changed: 1$/m);
  assert.doesNotMatch(text, /m1-handoff|claude|codex|coordinate|pr-review|queue/, "counts only");
  assert.equal(text, read("expected.txt"), "expected.txt is the current output");
});

test("AC-1220203-2: blank sheets show twelve unavailable and score nothing", () => {
  const blank = sheet("blank.json");
  assert.deepEqual(tally(blank, blank), { measured: 0, retained: 0, changed: 0, unavailable: 12 });
  const got = JSON.parse(run(["--json", `${DIR}/blank.json`, `${DIR}/blank.json`]));
  assert.deepEqual(got, { measured: 0, retained: 0, changed: 0, gained: 0, missed: 0, unknown: 0, unavailable: 12 });
  // A blank sheet against a completed one still scores nothing: an empty row is never filled in from the other side.
  assert.equal(JSON.parse(run(["--json", `${DIR}/blank.json`, `${DIR}/after.json`])).unavailable, 12);
  assert.equal(run([`${DIR}/blank.json`, `${DIR}/blank.json`]), read("expected-blank.txt"));
});

test("the README's copyable commands are the ones the tests run, and it says how to swap in observations", () => {
  const readme = read("README.md");
  assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${DIR}/before.json ${DIR}/after.json`));
  assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${DIR}/blank.json ${DIR}/blank.json`));
  assert.match(readme, /## Replace the simulated choices with saved observations/);
});
