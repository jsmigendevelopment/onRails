// #1935: `[insights] model = "unknown"` in docs/profile.toml keeps model IDs out of what agents post and commit. The
// writer records `unknown` whatever it is given, and check-review.mjs refuses a draft verdict that holds a model ID.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { parseLine } from "../src/insights-record.mjs";
import { block, check, fails, footer, header, passes, ROOT, SCRIPT } from "./check-review-fixtures.mjs";
import { REPO, SCRIPTS, git } from "./insights-land-fakes.mjs";

const WRITER = join(REPO, SCRIPTS, "insights.mjs");
const SWITCH = /\[insights\] model = "unknown"/;
const ON = '[insights]\nmodel = "unknown" # #1935\n';
// Model IDs built from parts, so the repo commits none (#1935).
const id = (...parts) => parts.join("-");
const IDS = [
  id("claude", "opus", "9", "9"), id("claude", "sonnet", "9"), id("claude", "haiku", "9", "9", "20990101"),
  id("claude", "fable", "9"), id("claude", "9", "9", "sonnet", "20990101"), `anthropic.${id("claude", "opus", "9")}`,
  id("Claude", "Opus", "9"), id("gpt", "9o"), id("gemini", "9.9", "pro"),
];
const [ID] = IDS;

/** A git checkout with `profile` as its docs/profile.toml, or none when it is null. */
function project(profile) {
  const dir = tmp("model-names-");
  git(dir, "init", "-q", "-b", "main");
  if (profile !== null) {
    mkdirSync(join(dir, "docs"));
    writeFileSync(join(dir, "docs/profile.toml"), profile);
  }
  return dir;
}

function writer(dir, args) {
  const env = safeEnv({ ONRAILS_NOW: "2026-12-12T10:00:00Z" });
  delete env.CLAUDE_PROJECT_DIR;
  return spawnSync(process.execPath, [WRITER, ...args], { cwd: dir, encoding: "utf8", env });
}

const JOB = ["job", "job=review-code", "pr=40", `sha=${"a".repeat(40)}`, "outcome=pass", `model=${ID}`, "effort=high", "tool=claude-code"];
const review = (text, record = {}) => [header("pass"), text, block([]), footer(record), ""].join("\n");
const reviewIn = (dir, draft) => check(draft, { cwd: dir, path: resolve(ROOT, SCRIPT) });

test("AC-1935-1: WHEN the switch is on and the writer is given a model ID THEN the record says unknown and the Run: line says unknown", () => {
  const dir = project(ON);
  const r = writer(dir, ["line", ...JOB, "model_from=system-prompt"]);
  assert.equal(r.status, 0, r.stderr);
  const record = parseLine(r.stdout.split("\n")[0]);
  assert.equal(record.model, "unknown");
  assert.equal(record.model_from, "profile-forbids-model-names");
  const run = r.stdout.split("\n").find((l) => l.startsWith("Run: "));
  assert.equal(run, "Run: review-code · unknown · high · unknown · #40 @ aaaaaaa · unknown: profile-forbids-model-names");
  assert.doesNotMatch(r.stdout, new RegExp(ID));

  const w = writer(dir, ["write", "job", "job=build", "issue=5", "outcome=started", `model=${ID}`]);
  assert.equal(w.status, 0, w.stderr);
  const day = join(dir, "docs/insights/2026-12-12");
  const [file] = readdirSync(day);
  const saved = JSON.parse(readFileSync(join(day, file), "utf8"));
  assert.equal(saved.model, "unknown");
  assert.equal(saved.model_from, "profile-forbids-model-names");
});

test("AC-1935-2: WHEN the switch is on and a draft verdict holds a model ID THEN check-review.mjs exits non-zero and names the switch", () => {
  const dir = project(ON);
  passes(reviewIn(dir, review("Reviewed in claude-code.")));
  for (const model of IDS) {
    fails(reviewIn(dir, review(`Reviewed with ${model}.`)), SWITCH);
    fails(reviewIn(dir, review("Reviewed.", { model })), SWITCH);
  }
  const result = reviewIn(dir, review(`Reviewed with ${ID}.`));
  assert.doesNotMatch(result.stderr, new RegExp(ID), "the refusal doesn't repeat the ID");
  assert.match(result.stderr, /^check-review: line 4: /);
});

test("AC-1935-3: WHEN the switch is off THEN the writer keeps the model and check-review passes a model ID", () => {
  for (const profile of [null, "[lanes]\ncoordination_issue = 7\n", '[insights]\nwriters = ["bot:1"]\n', '[insights]\n# model = "unknown"\n']) {
    const dir = project(profile);
    const r = writer(dir, ["line", ...JOB]);
    assert.equal(r.status, 0, r.stderr);
    const record = parseLine(r.stdout.split("\n")[0]);
    assert.equal(record.model, ID);
    assert.equal(record.model_from, undefined);
    passes(reviewIn(dir, review(`Reviewed with ${ID}.`, { model: ID })));
  }
});

test("#1935: WHEN the switch is set in a form it can't read THEN the writer and check-review refuse and say how to write it", () => {
  for (const value of ['"opus"', "unknown", "true"]) {
    const dir = project(`[insights]\nmodel = ${value}\n`);
    const r = writer(dir, ["line", ...JOB]);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, SWITCH);
    fails(reviewIn(dir, review("Reviewed.")), SWITCH);
  }
});

test("#1935: onRails' own docs/profile.toml turns the switch on", () => {
  const r = writer(REPO, ["line", ...JOB]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(parseLine(r.stdout.split("\n")[0]).model, "unknown");
  fails(check(review(`Reviewed with ${ID}.`)), SWITCH);
});

// The suites that ran the writer and the checker before #1935, now under onRails' own profile with the switch on.
const EXISTING = readdirSync(join(REPO, "cli/test"))
  .filter((f) => /^(?:insights-|check-review).*\.test\.mjs$/.test(f) && f !== "insights-model-names.test.mjs")
  .map((f) => join("cli/test", f));

test("AC-1935-4: WHEN the existing insights and check-review tests run THEN they pass", { timeout: 300000 }, () => {
  assert.ok(EXISTING.length > 30, `found ${EXISTING.length} suites`);
  const env = safeEnv();
  // Set by the outer runner: left in, the inner one would report to it instead of printing TAP.
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ["--test", "--test-reporter=tap", ...EXISTING], { cwd: REPO, encoding: "utf8", env, timeout: 280000 });
  assert.equal(r.status, 0, r.stdout.split("\n").filter((l) => /^not ok|^# (?:pass|fail)/.test(l)).join("\n"));
  assert.match(r.stdout, /^# fail 0$/m);
});
