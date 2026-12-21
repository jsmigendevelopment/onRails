// #3975 slice 3: scripts/lean/trigger-skips-by-skill.mjs gives each expected skill its own matching, missed and
// unavailable counts, reusing trigger-skips.mjs, so a timeout is never turned into a missed skill.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { skips } from "../../scripts/lean/trigger-skips.mjs";
import { skipsBySkill } from "../../scripts/lean/trigger-skips-by-skill.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/trigger-skips-by-skill.mjs", import.meta.url));
const COMPANION = fileURLToPath(new URL("../../scripts/lean/trigger-skips.mjs", import.meta.url));
const NAMES = ["build", "coordinate", "qa"];
const SECRET_PROMPT = "synthetic prompt text that must never be printed";

/** Synthetic sample: three qa prompts (one correct, one completed explicit null, one timeout) and one build miss. */
const SAMPLE = [
  { id: "case-01", outcome: "completed", expected: "qa", chosen: "qa", prompt: SECRET_PROMPT },
  { id: "case-02", outcome: "completed", expected: "qa", chosen: null, prompt: SECRET_PROMPT },
  { id: "case-03", outcome: "timeout", expected: "qa", prompt: SECRET_PROMPT },
  { id: "case-04", outcome: "completed", expected: "build", chosen: "coordinate", prompt: SECRET_PROMPT },
  { id: "case-05", outcome: "completed", expected: "made-up-skill", chosen: null, prompt: SECRET_PROMPT },
];

function skillsDir() {
  const dir = tmp("onrails-skips-by-skill-skills-");
  for (const n of NAMES) mkdirSync(join(dir, n));
  return dir;
}

function resultsFile(content) {
  const file = join(tmp("onrails-skips-by-skill-in-"), "results.json");
  writeFileSync(file, content);
  return file;
}

const runScript = (script, args) => spawnSync(process.execPath, [script, "--skills", skillsDir(), ...args], { encoding: "utf8", env: safeEnv() });
const run = (args) => runScript(SCRIPT, args);

test("AC-1220202-3: three qa prompts (correct, completed explicit null, timeout) show one match and one miss of two measured, one unavailable", () => {
  const qa = SAMPLE.slice(0, 3);
  const res = run(["--json", resultsFile(JSON.stringify(qa))]);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout), {
    totals: { measured: 2, matching: 1, missed: 1, elsewhere: 0, unknown: 0, unavailable: 1, notCompleted: 1, missingEvidence: 0 },
    skills: [{ skill: "qa", measured: 2, matching: 1, missed: 1, elsewhere: 0, unknown: 0, unavailable: 1, notCompleted: 1, missingEvidence: 0 }],
    unattributed: 0,
  });
  const md = run([resultsFile(JSON.stringify(qa))]);
  assert.equal(md.status, 0, md.stderr);
  assert.match(md.stdout, /^\| qa \| 1 \| 1 \| 0 \| 0 \| 2 \| 1 \(1 not completed, 0 missing evidence\) \|$/m);
});

test("rows per skill, the companion's totals alongside, unknown names and prompts never printed", () => {
  const file = resultsFile(JSON.stringify(SAMPLE));
  const before = readFileSync(file, "utf8");
  const res = run([file]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^\| build \| 0 \| 0 \| 1 \| 0 \| 1 \| 0 \(0 not completed, 0 missing evidence\) \|$/m);
  assert.match(res.stdout, /^\| qa \| 1 \| 1 \| 0 \| 0 \| 2 \| 1 \(1 not completed, 0 missing evidence\) \|$/m);
  assert.doesNotMatch(res.stdout, /^\| coordinate \|/m);
  assert.match(res.stdout, /^Not attributed to a skill \(expected missing or not a kit skill\): 1$/m);
  const companion = runScript(COMPANION, [file]);
  assert.equal(companion.status, 0, companion.stderr);
  assert.ok(res.stdout.includes(companion.stdout.trimEnd()), "the companion's totals appear unchanged");
  assert.doesNotMatch(res.stdout, /synthetic prompt|case-\d|made-up-skill/);
  assert.equal(readFileSync(file, "utf8"), before, "the results file is only read");
});

test("totals equal the companion's scoring, and rows add up to the attributed cases", () => {
  const r = skipsBySkill(SAMPLE, NAMES);
  assert.deepEqual(r.totals, skips(SAMPLE, NAMES));
  const rowCases = r.skills.reduce((n, s) => n + s.measured + s.unavailable, 0);
  assert.equal(rowCases + r.unattributed, SAMPLE.length);
  for (const s of r.skills) assert.equal(s.matching + s.missed + s.elsewhere + s.unknown, s.measured);
});

test("a failed launch or missing evidence stays unavailable in its skill's row, never a miss", () => {
  const r = skipsBySkill([
    { id: "a", outcome: "failed", expected: "build" },
    { id: "b", outcome: "completed", expected: "build" },
    { id: "c", outcome: "completed", expected: "build", chosen: "" },
  ], NAMES);
  assert.deepEqual(r.skills, [{ skill: "build", measured: 0, matching: 0, missed: 0, elsewhere: 0, unknown: 0, unavailable: 3, notCompleted: 1, missingEvidence: 2 }]);
});

test("usage and input errors exit 2 without printing input text", () => {
  assert.equal(run([]).status, 2);
  assert.equal(run(["--bogus", resultsFile("[]")]).status, 2);
  assert.equal(run([resultsFile("[]"), resultsFile("[]")]).status, 2);
  assert.equal(run([resultsFile(`{"cases": 1}`)]).status, 2);
  assert.equal(run([resultsFile(JSON.stringify([SAMPLE[0], SAMPLE[0]]))]).status, 2);
  const missing = run([join(tmp("onrails-skips-by-skill-none-"), "nope.json")]);
  assert.equal(missing.status, 2);
  assert.doesNotMatch(missing.stderr, /nope/);
  const empty = run([resultsFile("[]")]);
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stdout, /^\| \(none\) \|/m);
});
