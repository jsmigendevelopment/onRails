// #3976 slice 1: the m1-sample-planning prompt set, replayed through the real trigger-pairs.mjs CLI. The expected
// counts are worked out here from the sample's rows with this file's own reading of the rule, not the tool's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PAIRS = join(ROOT, "scripts/lean/trigger-pairs.mjs");
const REL = "scripts/lean/examples/m1-sample-planning/";
const at = (f) => join(ROOT, REL, f);
const load = (f) => JSON.parse(readFileSync(at(f), "utf8")).cases;

const before = load("before.json");
const after = load("after.json");
const HOSTS = ["claude", "codex"];
const SKILLS = ["idea", "join", "new"];
const IDS = ["m1-plan-01", "m1-plan-02", "m1-plan-03", "m1-plan-04", "m1-plan-05", "m1-plan-06"];

const node = (...args) => spawnSync(process.execPath, [PAIRS, ...args], { cwd: ROOT, encoding: "utf8", env: safeEnv() });
const report = (b, a) => {
  const res = node("--json", b, a);
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
};
const file = (rows) => {
  const f = join(tmp("onrails-sample-planning-"), "sheet.json");
  writeFileSync(f, JSON.stringify({ cases: rows }));
  return f;
};

// Independent tally: one pair per id and host, scored only when both sides record a choice.
function tally(b, a) {
  const key = (r) => `${r.id}|${r.host}`;
  const y = new Map(a.map((r) => [key(r), r]));
  const out = { measured: 0, retained: 0, changed: 0, gained: 0, missed: 0, unknown: 0, unavailable: 0 };
  for (const x of b) {
    const r = y.get(key(x));
    if (!r?.chosen || !x.chosen || r.expected !== x.expected) { out.unavailable += 1; continue; }
    out.measured += 1;
    if (x.chosen === x.expected) out[r.chosen === x.expected ? "retained" : "changed"] += 1;
    else out[r.chosen === x.expected ? "gained" : "missed"] += 1;
  }
  return out;
}

test("AC-1220203-1: the same reading-list goal in three settings, two readable requests per skill, no hints", () => {
  for (const sheet of [before, after]) {
    assert.equal(sheet.length, IDS.length * HOSTS.length);
    for (const h of HOSTS) assert.deepEqual(sheet.filter((r) => r.host === h).map((r) => r.id), IDS, "stable ids per host");
    for (const r of sheet) {
      assert.deepEqual(Object.keys(r).sort(), ["chosen", "expected", "host", "id", "prompt", "simulated"]);
      assert.equal(r.simulated, true, "every choice is marked simulated");
      assert.match(r.prompt, /reading|book/i, "one shared goal");
      assert.doesNotMatch(r.prompt, /\/\w|\b(?:idea|join|new)\b/i, "no slash command or skill name as a hint");
    }
  }
  const prompts = new Map(before.map((r) => [r.id, r]));
  for (const s of SKILLS) {
    const own = IDS.filter((i) => prompts.get(i).expected === s);
    assert.equal(own.length, 2, `two requests for ${s}`);
    assert.notEqual(prompts.get(own[0]).prompt, prompts.get(own[1]).prompt, "distinct requests");
  }
  for (const [i, r] of after.entries()) {
    assert.deepEqual([r.id, r.host, r.expected, r.prompt], [before[i].id, before[i].host, before[i].expected, before[i].prompt]);
  }
});

test("AC-1220203-1: the replay distinguishes idea, join and new and exposes exactly one simulated join to idea regression", () => {
  const expected = { measured: 12, retained: 11, changed: 1, gained: 0, missed: 0, unknown: 0, unavailable: 0 };
  assert.deepEqual(tally(before, after), expected, "the hand count agrees with the stated result");
  assert.deepEqual(report(at("before.json"), at("after.json")), expected);

  assert.ok(before.every((r) => r.chosen === r.expected), "before: every skill chosen where expected");
  const moved = after.filter((r) => r.chosen !== r.expected);
  assert.deepEqual(moved.map((r) => [r.id, r.host, r.expected, r.chosen]), [["m1-plan-03", "codex", "join", "idea"]]);
  const twin = after.find((r) => r.id === "m1-plan-03" && r.host === "claude");
  assert.equal(twin.chosen, "join", "the same case on the other host is untouched");
});

test("AC-1220203-1: grading onboarding as new project discovery would hide the regression", () => {
  // Misgrade every join row as idea: the regression turns into a gain and nothing reads as changed.
  const misgrade = (rows) => rows.map((r) => (r.expected === "join" ? { ...r, expected: "idea" } : r));
  const r = report(file(misgrade(before)), file(misgrade(after)));
  assert.equal(r.changed, 0);
  assert.equal(r.gained, 1);
  assert.notEqual(r.retained, 11);
});

test("AC-1220203-1: the README's one command prints expected.txt, counts only", () => {
  const readme = readFileSync(at("README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${REL}before.json ${REL}after.json`));
  const res = node(`${REL}before.json`, `${REL}after.json`);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, readFileSync(at("expected.txt"), "utf8"));
  assert.doesNotMatch(res.stdout, /m1-plan|claude|codex|reading/, "no ids, hosts or prompt text");
});
