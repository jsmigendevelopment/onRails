// #3337 slice 4: the offline m1-setup-package example, run through the real trigger-pairs.mjs CLI. The expected counts
// are worked out here from the example's key and sheets with this file's own reading of the rule, not the tool's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";

const PAIRS = fileURLToPath(new URL("../../scripts/lean/trigger-pairs.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../../scripts/lean/examples/m1-setup-package/", import.meta.url));
const SCORE = join(DIR, "score.mjs");
const at = (f) => join(DIR, f);
const load = (f) => JSON.parse(readFileSync(at(f), "utf8"));

const prompts = load("prompts.json").cases;
const key = load("key.json").cases;
const blank = load("sheet-blank.json").cases;
const before = load("sheet-before.json").cases;
const after = load("sheet-after.json").cases;
const HOSTS = ["claude", "codex"];

const node = (script, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
const counts = ({ measured, retained, changed, unavailable }) => ({ measured, retained, changed, unavailable });

// Independent tally: one pair per case id and host; a pair counts only when both sheets record a choice.
function tally(b, a) {
  const exp = new Map(key.map((c) => [c.id, c.expected]));
  const pick = (rows) => new Map(rows.map((r) => [`${r.id}|${r.host}`, r.chosen]));
  const x = pick(b);
  const y = pick(a);
  const out = { measured: 0, retained: 0, changed: 0, unavailable: 0 };
  for (const k of new Set([...x.keys(), ...y.keys()])) {
    const e = exp.get(k.split("|")[0]);
    if (!x.get(k) || !y.get(k)) { out.unavailable += 1; continue; }
    out.measured += 1;
    if (x.get(k) === e) out[y.get(k) === e ? "retained" : "changed"] += 1;
  }
  return out;
}

/** The key joined onto a sheet, built here rather than by score.mjs, to feed the CLI directly. */
function joined(rows) {
  const exp = new Map(key.map((c) => [c.id, c.expected]));
  const file = join(tmp("onrails-setup-package-"), "sheet.json");
  writeFileSync(file, JSON.stringify(rows.map((r) => ({ ...r, expected: exp.get(r.id) }))));
  return file;
}

test("AC-3337-4: four cases, two per skill, stable ids, the answer key apart from the prompts", () => {
  assert.deepEqual(prompts.map((c) => c.id), ["m1-pkg-01", "m1-pkg-02", "m1-pkg-03", "m1-pkg-04"]);
  assert.deepEqual(key.map((c) => c.id), prompts.map((c) => c.id));
  for (const p of prompts) assert.deepEqual(Object.keys(p).sort(), ["id", "prompt"], "a prompt carries no answer");
  for (const s of ["dependencies", "research"]) assert.equal(key.filter((c) => c.expected === s).length, 2);
  for (const c of key) assert.ok(c.why && !c.why.includes("\n"), "a one-line explanation per case");
  for (const sheet of [blank, before, after]) {
    for (const r of sheet) assert.deepEqual(Object.keys(r).sort(), ["chosen", "host", "id"], "a sheet carries no answer");
  }
});

test("AC-3337-4: the sheets keep the two hosts apart and change one choice to its neighbour on one host only", () => {
  for (const sheet of [blank, before, after]) {
    assert.equal(sheet.length, 8);
    for (const h of HOSTS) assert.deepEqual(sheet.filter((r) => r.host === h).map((r) => r.id), prompts.map((c) => c.id));
  }
  assert.ok(blank.every((r) => r.chosen === ""), "the blank sheet pre-fills nothing");
  const exp = new Map(key.map((c) => [c.id, c.expected]));
  assert.ok(before.every((r) => r.chosen === exp.get(r.id)));
  const moved = after.filter((r) => r.chosen !== exp.get(r.id));
  assert.equal(moved.length, 1);
  const neighbour = { dependencies: "research", research: "dependencies" };
  assert.equal(moved[0].chosen, neighbour[exp.get(moved[0].id)]);
  const twin = after.find((r) => r.id === moved[0].id && r.host !== moved[0].host);
  assert.equal(twin.chosen, exp.get(twin.id), "the same case on the other host is untouched");
});

test("AC-3337-4: replayed on each host with one changed choice, the paired report shows seven retained and one changed", () => {
  const expected = { measured: 8, retained: 7, changed: 1, unavailable: 0 };
  assert.deepEqual(tally(before, after), expected, "the hand count agrees with the stated result");

  const direct = node(PAIRS, "--json", joined(before), joined(after));
  assert.equal(direct.status, 0, direct.stderr);
  assert.deepEqual(counts(JSON.parse(direct.stdout)), expected);

  const scored = node(SCORE, "--json", at("sheet-before.json"), at("sheet-after.json"));
  assert.equal(scored.status, 0, scored.stderr);
  assert.deepEqual(counts(JSON.parse(scored.stdout)), expected);
});

test("AC-3337-4: blank sheets show eight unavailable and nothing measured", () => {
  const expected = { measured: 0, retained: 0, changed: 0, unavailable: 8 };
  assert.deepEqual(tally(blank, blank), expected);
  const direct = node(PAIRS, "--json", joined(blank), joined(blank));
  assert.equal(direct.status, 0, direct.stderr);
  assert.deepEqual(counts(JSON.parse(direct.stdout)), expected);
  const scored = node(SCORE, "--json", at("sheet-blank.json"), at("sheet-blank.json"));
  assert.equal(scored.status, 0, scored.stderr);
  assert.deepEqual(counts(JSON.parse(scored.stdout)), expected);
  // One completed sheet against a blank one is still all unavailable: nothing is credited from the other side.
  assert.equal(JSON.parse(node(SCORE, "--json", at("sheet-before.json"), at("sheet-blank.json")).stdout).unavailable, 8);
});

test("AC-3337-4: merging the hosts would change the counts, so the fixture keeps them apart", () => {
  const merged = (rows) => rows.map((r) => ({ ...r, host: "one" }));
  const file = (rows) => {
    const f = join(tmp("onrails-setup-package-merged-"), "sheet.json");
    writeFileSync(f, JSON.stringify({ cases: merged(rows) }));
    return f;
  };
  const res = node(SCORE, "--json", file(before), file(after));
  assert.equal(res.status, 2, "a repeated id and host is refused, never folded into one pair");
});

test("AC-3337-4: the folder's worked results are the CLI's text output, and the README's commands are the ones run", () => {
  const readme = readFileSync(at("README.md"), "utf8");
  const rel = "scripts/lean/examples/m1-setup-package/";
  for (const [a, b, out] of [["sheet-before.json", "sheet-after.json", "expected.txt"], ["sheet-blank.json", "sheet-blank.json", "expected-blank.txt"]]) {
    const res = node(SCORE, at(a), at(b));
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, readFileSync(at(out), "utf8"));
    assert.ok(readme.includes(`node ${rel}score.mjs ${rel}${a} ${rel}${b}`));
    assert.doesNotMatch(res.stdout, /m1-pkg|claude|codex/, "counts only");
  }
});
