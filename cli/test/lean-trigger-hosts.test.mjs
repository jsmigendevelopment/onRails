// #3091 slice 2: scripts/lean/trigger-hosts.mjs pairs two installed hosts' saved results by sample ID and kit revision,
// counts agreements, disagreements and unpaired cases from observed first choices, and leaves a case with no observed
// first choice unavailable and out of the measured denominator.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { firstChoice, hostPairs, parseResults } from "../../scripts/lean/trigger-hosts.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/trigger-hosts.mjs", import.meta.url));
const NAMES = ["build", "coordinate", "qa"];
const SECRET_PROMPT = "synthetic prompt text that must never be printed";
const KIT = "kit-rev-a1";

/** Synthetic sample: both hosts share s1-s4 and disagree on s4; Codex has an extra s5. s6 is on both hosts, but the
 * Codex run has no observed first choice: the missing input. */
const CLAUDE = [
  { id: "s1", kit: KIT, chosen: "build", prompt: SECRET_PROMPT },
  { id: "s2", kit: KIT, chosen: "coordinate", prompt: SECRET_PROMPT },
  { id: "s3", kit: KIT, chosen: "qa", prompt: SECRET_PROMPT },
  { id: "s4", kit: KIT, chosen: "build", prompt: SECRET_PROMPT },
  { id: "s6", kit: KIT, chosen: "qa", prompt: SECRET_PROMPT },
];
const CODEX = [
  { id: "s1", kit: KIT, chosen: "build", prompt: SECRET_PROMPT },
  { id: "s2", kit: KIT, chosen: "coordinate", prompt: SECRET_PROMPT },
  { id: "s3", kit: KIT, chosen: "qa", prompt: SECRET_PROMPT },
  { id: "s4", kit: KIT, chosen: "coordinate", prompt: SECRET_PROMPT },
  { id: "s5", kit: KIT, chosen: "build", prompt: SECRET_PROMPT },
  { id: "s6", kit: KIT, prompt: SECRET_PROMPT },
];

/** A skills folder holding only `NAMES`, so the counts don't move when the kit adds a skill. */
function skillsDir() {
  const dir = tmp("onrails-hosts-skills-");
  for (const n of NAMES) mkdirSync(join(dir, n));
  return dir;
}

function resultsFile(content) {
  const file = join(tmp("onrails-hosts-in-"), "results.json");
  writeFileSync(file, content);
  return file;
}

const run = (args) => spawnSync(process.execPath, [SCRIPT, "--skills", skillsDir(), ...args], { encoding: "utf8", env: safeEnv() });
const files = (a, b) => [`claude=${resultsFile(JSON.stringify(a))}`, `codex=${resultsFile(JSON.stringify(b))}`];

test("AC-1913212-1: four shared cases, one disagreement and one extra on Codex count three agreements, one disagreement, one unpaired", () => {
  const res = run(files(CLAUDE, CODEX));
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^Host selections from 4 measured paired cases, claude vs codex \(1 unavailable, 1 unpaired, not scored\)\.$/m);
  assert.match(res.stdout, /^Agreements: 3$/m);
  assert.match(res.stdout, /^Disagreements: 1$/m);
  assert.match(res.stdout, /^Unpaired \(on one host only\): 1$/m);
  assert.match(res.stdout, /^\| only on codex \(unpaired\) \| 1 \|$/m);
  assert.match(res.stdout, /^\| only on claude \(unpaired\) \| 0 \|$/m);
  assert.doesNotMatch(res.stdout, /synthetic prompt|\bs\d\b|kit-rev|\bbuild\b|\bcoordinate\b|\bqa\b/);
});

test("exact counts: pairs matched by sample ID and kit revision, only observed first choices scored", () => {
  assert.deepEqual(hostPairs(CLAUDE, CODEX, NAMES), {
    measured: 4, agree: 3, disagree: 1, unknown: 0, unpaired: 1, onlyFirst: 0, onlySecond: 1, unavailable: 1,
  });
});

test("the same sample ID on another kit revision is its own case, never paired with the first revision", () => {
  const claude = [{ id: "s1", kit: "rev-1", chosen: "build" }, { id: "s1", kit: "rev-2", chosen: "build" }];
  const codex = [{ id: "s1", kit: "rev-1", chosen: "qa" }];
  assert.deepEqual(hostPairs(claude, codex, NAMES), {
    measured: 1, agree: 0, disagree: 1, unknown: 0, unpaired: 1, onlyFirst: 1, onlySecond: 0, unavailable: 0,
  });
});

test("only the first observed choice counts; later choices never turn a disagreement into an agreement", () => {
  assert.equal(firstChoice({ choices: ["qa", "build"] }), "qa");
  assert.equal(firstChoice({ chosen: "build", choices: ["qa"] }), "build");
  assert.equal(firstChoice({ choices: [] }), undefined);
  assert.equal(firstChoice({ choices: ["", "build"] }), undefined);
  const claude = [{ id: "s1", kit: KIT, choices: ["build"] }];
  const codex = [{ id: "s1", kit: KIT, choices: ["qa", "build"] }];
  assert.deepEqual(hostPairs(claude, codex, NAMES), {
    measured: 1, agree: 0, disagree: 1, unknown: 0, unpaired: 0, onlyFirst: 0, onlySecond: 0, unavailable: 0,
  });
});

test("unknown names are counted apart and never printed", () => {
  const claude = [{ id: "u", kit: KIT, chosen: "made-up-skill" }, { id: "v", kit: KIT, chosen: "build" }];
  const codex = [{ id: "u", kit: KIT, chosen: "made-up-skill" }, { id: "v", kit: KIT, chosen: "build" }];
  assert.deepEqual(hostPairs(claude, codex, NAMES), {
    measured: 2, agree: 1, disagree: 0, unknown: 1, unpaired: 0, onlyFirst: 0, onlySecond: 0, unavailable: 0,
  });
  const res = run(files(claude, codex));
  assert.equal(res.status, 0, res.stderr);
  assert.doesNotMatch(res.stdout, /made-up-skill/);
});

test("AC-1913212-2: a case with no observed first choice is unavailable and out of the measured denominator", () => {
  const res = run(["--json", ...files({ cases: CLAUDE }, { cases: CODEX })]);
  assert.equal(res.status, 0, res.stderr);
  const r = JSON.parse(res.stdout);
  assert.deepEqual(r.hosts, ["claude", "codex"]);
  assert.equal(r.unavailable, 1);
  assert.equal(r.measured, 4);
  assert.equal(r.agree + r.disagree + r.unknown, r.measured);
  const ok = { id: "x", kit: KIT, chosen: "build" };
  for (const [a, b] of [
    [ok, { id: "x", kit: KIT }],
    [ok, { ...ok, chosen: null }],
    [{ ...ok, chosen: " " }, ok],
    [ok, { id: "x", kit: KIT, choices: [] }],
    [{ ...ok, kit: undefined }, { ...ok, kit: undefined }],
    [{ ...ok, id: undefined }, { ...ok, id: undefined }],
    [ok, { id: "x", kit: KIT, chosen: "", choices: ["build"] }],
  ]) {
    const r1 = hostPairs([a], [b], NAMES);
    assert.equal(r1.measured, 0);
    assert.equal(r1.agree + r1.disagree, 0);
    assert.ok(r1.unavailable >= 1);
  }
});

test("only unavailable evidence: nothing measured, nothing credited", () => {
  const res = run(files([{ id: "a", kit: KIT, chosen: "build" }], [{ id: "a", kit: KIT }]));
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^Host selections from 0 measured paired cases, claude vs codex \(1 unavailable, 0 unpaired, not scored\)\.$/m);
  assert.match(res.stdout, /^Agreements: 0$/m);
  assert.match(res.stdout, /^Disagreements: 0$/m);
});

test("bare paths take default host labels, and JSON Lines input reads the same as a JSON array", () => {
  const res = run([resultsFile(JSON.stringify(CLAUDE)), resultsFile(CODEX.map((c) => JSON.stringify(c)).join("\n"))]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /first host vs second host/);
  assert.match(res.stdout, /^Agreements: 3$/m);
  assert.deepEqual(parseResults(CODEX.map((c) => JSON.stringify(c)).join("\n")), CODEX);
});

test("usage and input errors exit 2 without printing input text", () => {
  assert.equal(run([]).status, 2);
  assert.equal(run([resultsFile("[]")]).status, 2);
  assert.equal(run(["--bogus", "x", "y"]).status, 2);
  assert.equal(run([resultsFile(`{"cases": 1}`), resultsFile("[]")]).status, 2);
  assert.equal(run([`codex=${resultsFile("[]")}`, `codex=${resultsFile("[]")}`]).status, 2);
  const dup = { id: "a", kit: KIT, chosen: "build" };
  assert.equal(run(files([dup, dup], [dup])).status, 2);
  const missing = run([join(tmp("onrails-hosts-none-"), "nope.json"), resultsFile("[]")]);
  assert.equal(missing.status, 2);
  assert.doesNotMatch(missing.stderr, /nope/);
});
