// #3976 slice 4: the m1-sample-checks prompt set, replayed through the real scripts/lean/trigger-pairs.mjs. It must
// tell a preview check (qa) from a manual exercise (test-by-hand-as-the-user) and fault diagnosis (diagnose), and expose
// exactly one simulated diagnose to qa regression. The expected counts are worked out here, not taken from the tool.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";

const PAIRS = fileURLToPath(new URL("../../scripts/lean/trigger-pairs.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../../scripts/lean/examples/m1-sample-checks/", import.meta.url));
const REL = "scripts/lean/examples/m1-sample-checks/";
const at = (f) => join(DIR, f);
const load = (f) => JSON.parse(readFileSync(at(f), "utf8"));

const before = load("before.json");
const after = load("after.json");
const SKILLS = ["qa", "test-by-hand-as-the-user", "diagnose"];
const HOSTS = ["claude", "codex"];
const node = (...args) => spawnSync(process.execPath, [PAIRS, ...args], { encoding: "utf8" });
const key = (c) => `${c.id}|${c.host}`;

test("AC-1220203-4: readable prompts, stable ids, both hosts, two requests per skill, all choices marked simulated", () => {
  for (const f of [before, after]) {
    assert.equal(f.simulated, true);
    assert.equal(f.cases.length, 12);
    for (const h of HOSTS) {
      const rows = f.cases.filter((c) => c.host === h);
      assert.deepEqual(rows.map((c) => c.id), ["m1-chk-01", "m1-chk-02", "m1-chk-03", "m1-chk-04", "m1-chk-05", "m1-chk-06"]);
      for (const s of SKILLS) assert.equal(rows.filter((c) => c.expected === s).length, 2, `two requests for ${s} on ${h}`);
    }
    for (const c of f.cases) {
      assert.equal(c.simulated, true, "every choice is explicitly simulated");
      assert.ok(c.prompt.length > 40 && !c.prompt.includes("\n"), "a readable one-line prompt");
      assert.doesNotMatch(c.prompt, /\/\w|\bqa\b|diagnos|test-by-hand|by hand as the user/i, "no skill name or slash command as a hint");
    }
  }
  // Same prompts, ids and expectations on both sides: only `chosen` may differ.
  const strip = ({ chosen, ...rest }) => rest;
  assert.deepEqual(after.cases.map(strip), before.cases.map(strip));
});

test("AC-1220203-4: before distinguishes all three skills; after has exactly one diagnose to qa move on one host", () => {
  assert.ok(before.cases.every((c) => c.chosen === c.expected), "before routes each request to its own skill");
  const prior = new Map(before.cases.map((c) => [key(c), c.chosen]));
  const moved = after.cases.filter((c) => c.chosen !== prior.get(key(c)));
  assert.equal(moved.length, 1);
  assert.deepEqual([moved[0].expected, prior.get(key(moved[0])), moved[0].chosen], ["diagnose", "diagnose", "qa"]);
  const twin = after.cases.find((c) => c.id === moved[0].id && c.host !== moved[0].host);
  assert.equal(twin.chosen, "diagnose", "the same case on the other host is untouched");
});

test("AC-1220203-4: the one-command replay reports 11 retained and 1 changed, exactly as expected.txt says", () => {
  const files = [at("before.json"), at("after.json")];
  const text = node(...files);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, readFileSync(at("expected.txt"), "utf8"));
  assert.doesNotMatch(text.stdout, /m1-chk|claude|codex|invoice|preview/, "counts only, no ids, hosts or prompt text");

  const json = node("--json", ...files);
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), { measured: 12, retained: 11, changed: 1, gained: 0, missed: 0, unknown: 0, unavailable: 0 });

  const readme = readFileSync(at("README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/trigger-pairs.mjs ${REL}before.json ${REL}after.json`), "the README shows the command run here");
});

test("AC-1220203-4: a page load accepted as diagnosis is caught, and without it nothing is flagged", () => {
  const write = (cases) => {
    const f = join(tmp("onrails-m1-sample-checks-"), "sheet.json");
    writeFileSync(f, JSON.stringify({ cases }));
    return f;
  };
  // Both diagnose requests sent to qa on both hosts: four changed, none retained among them.
  const allToQa = after.cases.map((c) => (c.expected === "diagnose" ? { ...c, chosen: "qa" } : c));
  const worse = JSON.parse(node("--json", at("before.json"), write(allToQa)).stdout);
  assert.equal(worse.changed, 4);
  assert.equal(worse.retained, 8);
  // No regression: replaying before against itself flags nothing.
  const same = JSON.parse(node("--json", at("before.json"), at("before.json")).stdout);
  assert.equal(same.changed, 0);
  assert.equal(same.retained, 12);
});
