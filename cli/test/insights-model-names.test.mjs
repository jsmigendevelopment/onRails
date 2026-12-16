// #1935: `[insights] model = "unknown"` in docs/profile.toml keeps model IDs out of what agents post and commit. The
// writer records `unknown` whatever it is given, and check-review.mjs refuses a draft verdict that holds a model ID.
// #1941: the module is imported as a namespace, so the file loads on main, where checkoutRootAbove isn't exported yet.
// AC-1935-4: onRails' own writer and checker run under its profile, which turns the switch on (the "onRails' own
// profile" and AC-1941-1 tests below). Six insights suites run with it off, through switchOffKit() (#1948).
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import * as records from "../src/insights-record.mjs";
import { block, check, fails, footer, header, passes, ROOT, SCRIPT } from "./check-review-fixtures.mjs";
import { REPO, SCRIPTS, git } from "./insights-land-fakes.mjs";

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

function writer(dir, args, projectDir, kit = REPO) {
  const env = safeEnv({ ONRAILS_NOW: "2026-12-12T10:00:00Z" });
  if (projectDir) env.CLAUDE_PROJECT_DIR = projectDir;
  else delete env.CLAUDE_PROJECT_DIR;
  return spawnSync(process.execPath, [join(kit, SCRIPTS, "insights.mjs"), ...args], { cwd: dir, encoding: "utf8", env });
}

const JOB = ["job", "job=review-code", "pr=40", `sha=${"a".repeat(40)}`, "outcome=pass", `model=${ID}`, "effort=high", "tool=claude-code"];
const review = (text, record = {}) => [header("pass"), text, block([]), footer(record), ""].join("\n");
function reviewIn(dir, draft, projectDir, kit = ROOT) {
  const env = safeEnv();
  if (projectDir) env.CLAUDE_PROJECT_DIR = projectDir;
  else delete env.CLAUDE_PROJECT_DIR;
  return check(draft, { cwd: dir, path: resolve(kit, SCRIPT), env });
}
/** `dir` with a copy of the kit's scripts, so the scripts' own checkout is `dir`, with its profile, not onRails'. */
function ownKit(dir) {
  cpSync(join(REPO, ".agents"), join(dir, ".agents"), { recursive: true });
  return dir;
}
/** A folder in no git checkout. */
function scratch() {
  const dir = tmp("model-names-scratch-");
  assert.equal(records.checkoutRootAbove(dir), null, `${dir} is in a checkout`);
  return dir;
}

test("AC-1935-1: WHEN the switch is on and the writer is given a model ID THEN the record says unknown and the Run: line says unknown", () => {
  const dir = project(ON);
  const r = writer(dir, ["line", ...JOB, "model_from=system-prompt"]);
  assert.equal(r.status, 0, r.stderr);
  const record = records.parseLine(r.stdout.split("\n")[0]);
  assert.equal(record.model, "unknown");
  assert.equal(record.model_from, "profile-forbids-model-names");
  const run = r.stdout.split("\n").find((l) => l.startsWith("Run: "));
  assert.equal(run, "Run: review-code · unknown · high · unknown · #40 @ aaaaaaa · unknown: profile-forbids-model-names");
  assert.doesNotMatch(r.stdout, new RegExp(ID));

  const w = writer(dir, ["write", "job", "job=build", "issue=5", "outcome=started", `model=${ID}`]);
  assert.equal(w.status, 0, w.stderr);
  const saved = JSON.parse(readFileSync(w.stdout.trim(), "utf8"));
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
    const dir = ownKit(project(profile));
    const r = writer(dir, ["line", ...JOB], undefined, dir);
    assert.equal(r.status, 0, r.stderr);
    const record = records.parseLine(r.stdout.split("\n")[0]);
    assert.equal(record.model, ID);
    assert.equal(record.model_from, undefined);
    passes(reviewIn(dir, review(`Reviewed with ${ID}.`, { model: ID }), undefined, dir));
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
  assert.equal(records.parseLine(r.stdout.split("\n")[0]).model, "unknown");
  fails(check(review(`Reviewed with ${ID}.`)), SWITCH);
});

test("#1935: WHEN the switch is on and check-review runs from a subfolder or a scratch folder THEN a draft holding a model ID exits 1", () => {
  const sub = join(project(ON), "a", "b");
  mkdirSync(sub, { recursive: true });
  // The scratch folder is in no checkout, so the checker's own checkout decides: onRails', with the switch on.
  for (const dir of [sub, join(ROOT, "docs"), join(ROOT, ".agents", "skills", "pr-review"), scratch()]) {
    fails(reviewIn(dir, review(`Reviewed with ${ID}.`)), SWITCH);
    passes(reviewIn(dir, review("Reviewed in claude-code.")));
  }
});

test("#1935: WHEN the writer runs from a subfolder or outside any checkout THEN its line says unknown", () => {
  const sub = join(project(ON), "a");
  mkdirSync(sub);
  for (const dir of [sub, scratch()]) {
    const r = writer(dir, ["line", ...JOB]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(records.parseLine(r.stdout.split("\n")[0]).model, "unknown");
    assert.doesNotMatch(r.stdout, new RegExp(ID));
  }
});

// TOML spellings of the switch: the same table and key read as on, and the forms the reader doesn't parse fail closed.
for (const profile of ['[ insights ]\nmodel = "unknown"\n', '  [insights]\n  model = "unknown"\n', '[insights]\n"model" = "unknown"\n']) {
  test(`#1935: WHEN the profile is ${JSON.stringify(profile)} THEN the switch is on`, () => {
    const dir = project(profile);
    const r = writer(dir, ["line", ...JOB]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(records.parseLine(r.stdout.split("\n")[0]).model, "unknown");
    fails(reviewIn(dir, review(`Reviewed with ${ID}.`)), SWITCH);
  });
}

for (const profile of ['insights.model = "unknown"\n', 'insights = { model = "unknown" }\n']) {
  test(`#1935: WHEN the profile is ${JSON.stringify(profile)} THEN the writer exits 2 and check-review exits 1, saying how to write it`, () => {
    const dir = project(profile);
    const r = writer(dir, ["line", ...JOB]);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, SWITCH);
    fails(reviewIn(dir, review("Reviewed.")), SWITCH);
  });
}

test("AC-1941-1: WHEN CLAUDE_PROJECT_DIR names a checkout without the switch and the checker's own checkout has it on THEN a draft holding a model ID is refused", () => {
  for (const profile of [null, "[lanes]\ncoordination_issue = 7\n"]) {
    const other = project(profile);
    fails(reviewIn(other, review(`Reviewed with ${ID}.`), other), SWITCH);
    passes(reviewIn(other, review("Reviewed in claude-code."), other));
    const r = writer(other, ["line", ...JOB], other);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(records.parseLine(r.stdout.split("\n")[0]).model, "unknown");
  }
});

test("AC-1941-2: WHEN an empty .git file or folder sits in the checker's working folder THEN the checker still finds the real checkout and refuses the draft", () => {
  for (const stray of ["file", "folder"]) {
    const sub = join(project(ON), "a");
    mkdirSync(sub);
    if (stray === "file") writeFileSync(join(sub, ".git"), "");
    else mkdirSync(join(sub, ".git"));
    fails(reviewIn(sub, review(`Reviewed with ${ID}.`)), SWITCH);
    const r = writer(sub, ["line", ...JOB]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(records.parseLine(r.stdout.split("\n")[0]).model, "unknown");
  }
  // Outside any real checkout, a stray one is no root: the checker's own checkout decides.
  const lone = tmp("model-names-stray-");
  writeFileSync(join(lone, ".git"), "");
  assert.equal(records.checkoutRootAbove(lone), null);
  fails(reviewIn(lone, review(`Reviewed with ${ID}.`)), SWITCH);
});

for (const profile of ['[[insights]]\nmodel = "unknown"\n', '["ins\\u0069ghts"]\nmodel = "unknown"\n', '[insights]\n"mod\\u0065l" = "unknown"\n']) {
  test(`AC-1941-3: WHEN the profile is ${JSON.stringify(profile)} THEN the writer exits 2 and check-review exits 1, saying how to write it`, () => {
    const dir = project(profile);
    const r = writer(dir, ["line", ...JOB]);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, SWITCH);
    fails(reviewIn(dir, review("Reviewed.")), SWITCH);
  });
}

test("AC-1941-3: WHEN [insights] holds only model-name = \"x\" THEN the writer and check-review treat the switch as off", () => {
  for (const profile of ['[insights]\nmodel-name = "x"\n', '[insights]\n"model-name" = "x"\n']) {
    const dir = ownKit(project(profile));
    const r = writer(dir, ["line", ...JOB], dir, dir);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(records.parseLine(r.stdout.split("\n")[0]).model, ID);
    passes(reviewIn(dir, review(`Reviewed with ${ID}.`, { model: ID }), dir, dir));
  }
});

test("#1941: WHEN check-review runs in a linked worktree with CLAUDE_PROJECT_DIR unset THEN a draft holding a model ID is refused", () => {
  const main = project(ON);
  git(main, "add", "docs/profile.toml");
  git(main, "commit", "-q", "-m", "first");
  const linked = join(tmp("model-names-linked-"), "wt");
  git(main, "worktree", "add", "-q", "--detach", linked);
  assert.match(readFileSync(join(linked, ".git"), "utf8"), /^gitdir: \//, "git writes an absolute gitdir");
  assert.equal(records.checkoutRootAbove(join(linked, "docs")), linked);
  ownKit(linked);
  fails(reviewIn(linked, review(`Reviewed with ${ID}.`), undefined, linked), SWITCH);
  passes(reviewIn(linked, review("Reviewed in claude-code."), undefined, linked));
});

// Display names built from parts too (#1940): a family word directly followed by a version number.
const word = (...parts) => parts.join("");
const NAMES = [
  word("Opus", " 9"), word("Claude ", "Sonnet", " 9.9"), word("haiku", "-9"), word("Fable", " v9"), word("SONNET", "  9"), word("opus", "9"),
];

test("AC-1940-1: WHEN the switch is on and a draft holds a family word followed by a version number THEN check-review exits non-zero and names the switch, not the name", () => {
  const dir = project(ON);
  for (const name of NAMES) {
    fails(reviewIn(dir, review(`Reviewed with ${name}.`)), SWITCH);
    fails(reviewIn(dir, review("Reviewed.", { model: name })), SWITCH);
  }
  const result = reviewIn(dir, review(`Reviewed with ${NAMES[1]}.`));
  assert.match(result.stderr, /^check-review: line 4: holds a model display name/);
  assert.doesNotMatch(result.stderr, new RegExp(NAMES[1]), "the refusal doesn't repeat the name");
});

test("AC-1940-2: WHEN the draft holds a bare family word in prose, the tool name or the footer THEN it passes", () => {
  const dir = project(ON);
  for (const text of [
    word("An ", "opus", " of tests, a ", "sonnet", " and a ", "haiku", " about ", "fable", "s."),
    "Reviewed in claude-code 2.1 and Claude Code.",
    "Checked 3 files, then 12 more.",
  ]) passes(reviewIn(dir, review(text)));
  passes(reviewIn(dir, review("Reviewed.")));
});

test("AC-1940-3: WHEN the switch is off THEN check-review passes a display name as on main", () => {
  for (const profile of [null, '[insights]\n# model = "unknown"\n']) {
    const dir = ownKit(project(profile));
    passes(reviewIn(dir, review(`Reviewed with ${NAMES[0]}.`, { model: NAMES[0] }), undefined, dir));
  }
});
