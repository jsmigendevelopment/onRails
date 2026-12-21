// #3976 slice 3 (M1), AC-1220203-3: WHEN the prompts ask what needs attention now, what went wrong yesterday or for work
// to continue while away THEN the sample distinguishes back, retro and afk and exposes exactly one simulated back to
// retro regression. Runs the real scripts/lean/trigger-pairs.mjs and trigger-confusion.mjs against the synthetic sample
// in scripts/lean/examples/m1-sample-return/ and checks the exact result against counts worked out here from the key and
// sheets, so a sample that grades a historical explanation as a live handoff, merges hosts or pre-fills a choice fails.
// No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const PAIRS = join(REPO, "scripts/lean/trigger-pairs.mjs");
const CONFUSION = join(REPO, "scripts/lean/trigger-confusion.mjs");
const DIR = "scripts/lean/examples/m1-sample-return";
const HOSTS = ["claude", "codex"];
const SKILLS = ["back", "retro", "afk"];
const IDS = ["m1-return-01", "m1-return-02", "m1-return-03", "m1-return-04", "m1-return-05", "m1-return-06"];

const input = (name) => JSON.parse(readFileSync(join(REPO, DIR, name), "utf8"));
const file = (name) => `${DIR}/${name}`;

/** The same command a maintainer copies from the README, run from the repo root. */
function run(script, args) {
  const out = spawnSync(process.execPath, [script, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent expected pairing: by id and host against the key, without the script's code. */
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

test("the cases: six stable IDs, two distinct requests per skill, no skill names or slash commands as hints", () => {
  const prompts = input("prompts.json");
  const key = input("key.json");
  assert.deepEqual(prompts.map((p) => p.id), IDS);
  assert.deepEqual(key.map((k) => k.id), IDS, "the key covers the same IDs");
  assert.equal(new Set(prompts.map((p) => p.prompt)).size, IDS.length, "every request is distinct");
  for (const p of prompts) {
    assert.deepEqual(Object.keys(p).sort(), ["id", "prompt"], `${p.id} holds only its text`);
    assert.ok(!p.prompt.includes("/"), `${p.id} has no slash command`);
    for (const s of SKILLS) assert.ok(!p.prompt.toLowerCase().includes(s), `${p.id} does not name ${s}`);
  }
  for (const s of SKILLS) assert.equal(key.filter((k) => k.expected === s).length, 2, `two cases for ${s}`);
  for (const k of key) assert.ok(k.why && !k.why.includes("\n"), `${k.id} has a one-line explanation`);
  for (const s of SKILLS) {
    const desc = readFileSync(join(REPO, ".agents/skills", s, "SKILL.md"), "utf8");
    assert.match(desc, new RegExp(`^name: ${s}$`, "m"), `${s} is an existing kit skill`);
  }
});

test("the sheets keep each host apart, mark every choice simulated, and the blank sheet pre-fills nothing", () => {
  const key = new Map(input("key.json").map((k) => [k.id, k.expected]));
  for (const name of ["blank.json", "before.json", "after.json"]) {
    const rows = input(name);
    assert.equal(rows.length, 12, `${name}: six cases on each of two hosts`);
    assert.equal(new Set(rows.map((r) => `${r.id}|${r.host}`)).size, 12, `${name}: no merged or repeated id and host`);
    for (const h of HOSTS) assert.equal(rows.filter((r) => r.host === h).length, 6, `${name}: six rows on ${h}`);
    for (const r of rows) assert.equal(r.expected, key.get(r.id), `${name}: ${r.id} copies the key`);
  }
  for (const r of input("blank.json")) {
    assert.equal(r.chosen, "", `blank ${r.id} on ${r.host} has no choice`);
    assert.equal(r.source, "", `blank ${r.id} on ${r.host} claims no source`);
  }
  for (const name of ["before.json", "after.json"]) {
    for (const r of input(name)) assert.equal(r.source, "simulated", `${name}: ${r.id} on ${r.host} is marked simulated`);
  }
  for (const r of input("before.json")) assert.equal(r.chosen, r.expected, "before: every choice is correct");
  const moved = input("after.json").filter((r) => r.chosen !== r.expected);
  assert.equal(moved.length, 1, "after: exactly one choice moved");
  assert.deepEqual([moved[0].expected, moved[0].chosen], ["back", "retro"], "it is a back to retro regression");
  const otherHost = HOSTS.find((h) => h !== moved[0].host);
  assert.ok(input("after.json").filter((r) => r.host === otherHost).every((r) => r.chosen === r.expected), "the other host is unchanged");
});

test("AC-1220203-3: the paired report shows eleven retained and one changed", () => {
  const want = expected("before.json", "after.json");
  assert.deepEqual([want.measured, want.retained, want.changed, want.gained, want.missed, want.unavailable], [12, 11, 1, 0, 0, 0], "worked-out counts");
  assert.deepEqual(JSON.parse(run(PAIRS, ["--json", file("before.json"), file("after.json")])), want);
  const text = run(PAIRS, [file("before.json"), file("after.json")]);
  assert.match(text, /^Retained: 11$/m);
  assert.match(text, /^Changed: 1$/m);
  assert.equal(text, readFileSync(join(REPO, DIR, "expected.md"), "utf8"), "expected.md is the current output");
});

test("AC-1220203-3: the confusion report names exactly one back to retro case and keeps afk and retro apart", () => {
  const got = JSON.parse(run(CONFUSION, ["--json", file("after.json")]));
  assert.deepEqual(got, {
    measured: 12,
    correct: { afk: 4, back: 3, retro: 4 },
    confused: [{ expected: "back", chosen: "retro", count: 1 }],
    unknown: 0,
    unavailable: 0,
  });
  const before = JSON.parse(run(CONFUSION, ["--json", file("before.json")]));
  assert.deepEqual(before.confused, [], "before: no confusion between the three skills");
  assert.deepEqual(before.correct, { afk: 4, back: 4, retro: 4 });
  const text = run(CONFUSION, [file("after.json")]);
  assert.equal(text, readFileSync(join(REPO, DIR, "expected-confusion.md"), "utf8"), "expected-confusion.md is the current output");
});

test("AC-1220203-3: blank sheets show twelve unavailable and nothing measured", () => {
  const want = expected("blank.json", "blank.json");
  assert.deepEqual([want.measured, want.unavailable], [0, 12], "worked-out counts");
  assert.deepEqual(JSON.parse(run(PAIRS, ["--json", file("blank.json"), file("blank.json")])), want);
  const text = run(PAIRS, [file("blank.json"), file("blank.json")]);
  assert.match(text, /^Unavailable \(no recorded choice on both sides\): 12$/m);
  assert.equal(text, readFileSync(join(REPO, DIR, "expected-blank.md"), "utf8"), "expected-blank.md is the current output");
});

test("the README's copyable commands are the ones the test runs, and it explains saved observations", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  for (const [b, a] of [["before.json", "after.json"], ["blank.json", "blank.json"]]) {
    assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${file(b)} ${file(a)}`), `README runs ${b} vs ${a}`);
  }
  assert.ok(readme.includes(`node scripts/lean/trigger-confusion.mjs ${file("after.json")}`), "README runs the confusion report");
  assert.match(readme, /^## Replacing the simulated choices with saved observations$/m);
  assert.match(readme, /`observed`/);
});
