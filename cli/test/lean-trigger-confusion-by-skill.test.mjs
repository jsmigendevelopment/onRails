// #3975 slice 4: scripts/lean/trigger-confusion-by-skill.mjs gives each expected skill its own diversion count and names
// where each diversion went, reusing trigger-confusion.mjs, so build -> coordinate never merges with coordinate -> build.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { confusion } from "../../scripts/lean/trigger-confusion.mjs";
import { confusionBySkill } from "../../scripts/lean/trigger-confusion-by-skill.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/trigger-confusion-by-skill.mjs", import.meta.url));
const COMPANION = fileURLToPath(new URL("../../scripts/lean/trigger-confusion.mjs", import.meta.url));
const NAMES = ["build", "coordinate", "qa"];
const SECRET_PROMPT = "synthetic prompt text that must never be printed";

/** Synthetic sample: three build cases (two kept, one to coordinate) and one coordinate case routed to build. */
const AC = [
  { id: "case-01", expected: "build", chosen: "build", prompt: SECRET_PROMPT },
  { id: "case-02", expected: "build", chosen: "build", prompt: SECRET_PROMPT },
  { id: "case-03", expected: "build", chosen: "coordinate", prompt: SECRET_PROMPT },
  { id: "case-04", expected: "coordinate", chosen: "build", prompt: SECRET_PROMPT },
];
/** The AC cases plus an unknown destination, an unavailable case and a case expecting an unknown name. */
const SAMPLE = [
  ...AC,
  { id: "case-05", expected: "qa", chosen: "made-up-skill", prompt: SECRET_PROMPT },
  { id: "case-06", expected: "qa", prompt: SECRET_PROMPT },
  { id: "case-07", expected: "made-up-skill", chosen: "build", prompt: SECRET_PROMPT },
];

function skillsDir() {
  const dir = tmp("onrails-confusion-by-skill-skills-");
  for (const n of NAMES) mkdirSync(join(dir, n));
  return dir;
}

function resultsFile(content) {
  const file = join(tmp("onrails-confusion-by-skill-in-"), "results.json");
  writeFileSync(file, content);
  return file;
}

const runScript = (script, args) => spawnSync(process.execPath, [script, "--skills", skillsDir(), ...args], { encoding: "utf8", env: safeEnv() });
const run = (args) => runScript(SCRIPT, args);

test("AC-1220202-4: build shows one diversion in three, coordinate one in one, each destination named", () => {
  const res = run(["--json", resultsFile(JSON.stringify(AC))]);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout), {
    totals: {
      measured: 4,
      correct: { build: 2 },
      confused: [
        { expected: "build", chosen: "coordinate", count: 1 },
        { expected: "coordinate", chosen: "build", count: 1 },
      ],
      unknown: 0,
      unavailable: 0,
    },
    skills: [
      { skill: "build", measured: 3, correct: 2, diverted: 1, to: [{ skill: "coordinate", count: 1 }], unknown: 0, unavailable: 0 },
      { skill: "coordinate", measured: 1, correct: 0, diverted: 1, to: [{ skill: "build", count: 1 }], unknown: 0, unavailable: 0 },
    ],
    unattributed: 0,
  });
  const md = run([resultsFile(JSON.stringify(AC))]);
  assert.equal(md.status, 0, md.stderr);
  assert.match(md.stdout, /^\| build \| 1 of 3 \| coordinate: 1 \| 2 \| 0 \| 0 \|$/m);
  assert.match(md.stdout, /^\| coordinate \| 1 of 1 \| build: 1 \| 0 \| 0 \| 0 \|$/m);
});

test("rows per skill, the companion's totals alongside, unknown names and prompts never printed", () => {
  const file = resultsFile(JSON.stringify(SAMPLE));
  const before = readFileSync(file, "utf8");
  const res = run([file]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^\| qa \| 0 of 1 \| none \| 0 \| 1 \| 1 \|$/m);
  assert.match(res.stdout, /^Not attributed to a skill \(expected missing or not a kit skill\): 1$/m);
  const companion = runScript(COMPANION, [file]);
  assert.equal(companion.status, 0, companion.stderr);
  assert.ok(res.stdout.includes(companion.stdout.trimEnd()), "the companion's totals appear unchanged");
  assert.doesNotMatch(res.stdout, /synthetic prompt|case-\d|made-up-skill/);
  assert.equal(readFileSync(file, "utf8"), before, "the results file is only read");
});

test("totals equal the companion's scoring, and rows add up to the attributed cases", () => {
  const r = confusionBySkill(SAMPLE, NAMES);
  assert.deepEqual(r.totals, confusion(SAMPLE, NAMES));
  const rowCases = r.skills.reduce((n, s) => n + s.measured + s.unavailable, 0);
  assert.equal(rowCases + r.unattributed, SAMPLE.length);
  for (const s of r.skills) {
    assert.equal(s.correct + s.diverted + s.unknown, s.measured);
    assert.equal(s.to.reduce((n, t) => n + t.count, 0), s.diverted);
  }
});

test("a case with no recorded choice stays unavailable in its skill's row, never a diversion", () => {
  const r = confusionBySkill([{ id: "a", expected: "build" }, { id: "b", expected: "build", chosen: null }, { id: "c", expected: "build", chosen: " " }], NAMES);
  assert.deepEqual(r.skills, [{ skill: "build", measured: 0, correct: 0, diverted: 0, to: [], unknown: 0, unavailable: 3 }]);
});

test("usage and input errors exit 2 without printing input text", () => {
  assert.equal(run([]).status, 2);
  assert.equal(run(["--bogus", resultsFile("[]")]).status, 2);
  assert.equal(run([resultsFile("[]"), resultsFile("[]")]).status, 2);
  assert.equal(run([resultsFile(`{"cases": 1}`)]).status, 2);
  const missing = run([join(tmp("onrails-confusion-by-skill-none-"), "nope.json")]);
  assert.equal(missing.status, 2);
  assert.doesNotMatch(missing.stderr, /nope/);
  const empty = run([resultsFile("[]")]);
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stdout, /^\| \(none\) \|/m);
});
