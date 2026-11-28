// #749: `insights.mjs line` and `write` refuse, as a record is printed, what `carry` only found at the merge step: a
// review or check record with no sha, a review job with no sha or pr, and a review job that ends anything but pass or
// fail. The rules are the writer's alone (writeProblems): validate() and so every record already on main keep passing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { parseLine, validate, writeProblems } from "../src/insights-record.mjs";
import { recordProblem } from "../../.agents/skills/coordinate/scripts/insights-land.mjs";
import { REPO, SCRIPTS, SHA, git } from "./insights-land-fakes.mjs";

const WRITER = join(REPO, SCRIPTS, "insights.mjs");
const skill = (name) => readFileSync(join(REPO, ".agents/skills", name, "SKILL.md"), "utf8");

function run(args, cwd = REPO) {
  const env = safeEnv({ ONRAILS_NOW: "2026-11-28T10:00:00Z" });
  delete env.CLAUDE_PROJECT_DIR;
  return spawnSync(process.execPath, [WRITER, ...args], { cwd, encoding: "utf8", env });
}

const line = (...args) => run(["line", ...args]);
const refused = (r, ...names) => {
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.equal(r.stdout, "", "nothing is printed");
  for (const n of names) assert.match(r.stderr, new RegExp(`(^|[ ;])${n}:`), `names ${n}: ${r.stderr}`);
};
const prints = (r) => {
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return parseLine(r.stdout.split("\n")[0]);
};

const CHECK = ["check", "pr=40", "state=success", 'commands=[{"name":"npm test","result":"pass","seconds":4}]'];
const REVIEW = ["review", "pr=40", "round=1", "verdict=pass", "must=0", "nice=0"];

test("AC-749-1: WHEN line gets kind=review or kind=check with no sha THEN it exits 2 and names sha, and prints nothing", () => {
  refused(line(...REVIEW), "sha");
  refused(line(...CHECK), "sha");
  refused(line(...REVIEW, "sha=null"), "sha");
  assert.equal(prints(line(...REVIEW, `sha=${SHA}`)).sha, SHA);
  assert.equal(prints(line(...CHECK, `sha=${SHA}`)).sha, SHA);
});

test("AC-749-1: WHEN write gets kind=review or kind=check with no sha THEN it exits 2 and writes no file", unixOnly, () => {
  const dir = tmp("insights-required-");
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "README.md"), "x\n");
  refused(run(["write", ...REVIEW], dir), "sha");
  refused(run(["write", ...CHECK], dir), "sha");
  assert.equal(existsSync(join(dir, "docs")), false, "no docs/insights/ was made");
  const ok = run(["write", ...REVIEW, `sha=${SHA}`], dir);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(readdirSync(join(dir, "docs/insights/2026-11-28")).length, 1);
});

test("AC-749-2: WHEN a review- job has no sha or no pr THEN it exits 2 and names the missing field", () => {
  const base = ["job", "job=review-code", "outcome=pass"];
  refused(line(...base, "pr=40"), "sha");
  refused(line(...base, `sha=${SHA}`), "pr");
  refused(line(...base), "sha", "pr");
  refused(line("job", "job=review-security", "outcome=fail", "pr=40"), "sha");
  refused(line("job", "job=review-security", "outcome=fail", `sha=${SHA}`), "pr");
  assert.equal(prints(line(...base, "pr=40", `sha=${SHA}`)).job, "review-code");
  assert.equal(prints(line("job", "job=review-security", "outcome=fail", "pr=40", `sha=${SHA}`)).job, "review-security");
});

test("AC-749-2: WHEN a local-mode review job has no pull request but names its issue and sha THEN it still prints", () => {
  for (const pr of [[], ["pr=null"]]) {
    const r = line("job", "job=review-code", "outcome=pass", "issue=12", ...pr, `sha=${SHA}`);
    assert.equal(prints(r).issue, 12);
  }
  // With neither a pull request nor an issue, nothing says what was reviewed.
  refused(line("job", "job=review-code", "outcome=pass", "pr=null", `sha=${SHA}`), "pr");
});

test("AC-749-3: WHEN a review- job ends with an outcome other than pass or fail THEN it exits 2 and says a review job ends pass or fail", () => {
  for (const outcome of ["finished", "pr-opened", "started", "handed-off", "ended"]) {
    const r = line("job", "job=review-code", `outcome=${outcome}`, "pr=1", `sha=${SHA}`);
    refused(r, "outcome");
    assert.match(r.stderr, /a review job ends pass or fail/);
    assert.ok(r.stderr.includes(outcome), r.stderr);
  }
  const bare = line("job", "job=review-code", "pr=1", "outcome=finished");
  refused(bare, "sha", "outcome");
  for (const outcome of ["pass", "fail"]) {
    assert.equal(prints(line("job", "job=review-code", `outcome=${outcome}`, "pr=1", `sha=${SHA}`)).outcome, outcome);
  }
});

test("AC-749-4: WHEN a build job has outcome pr-opened or finished and no sha THEN it still prints, as today", () => {
  for (const outcome of ["pr-opened", "finished", "started", "handed-off", "stopped"]) {
    assert.equal(prints(line("job", "job=build", "issue=12", `outcome=${outcome}`)).outcome, outcome);
  }
  assert.equal(prints(line("job", "job=build", "issue=12", "outcome=finished", "pr=40", `sha=${SHA}`)).sha, SHA);
  // Other kinds and jobs keep their wider rule: a qa job is no review job.
  assert.equal(prints(line("job", "job=qa", "pr=40", "outcome=pass")).job, "qa");
  assert.equal(prints(line("note", "issue=12", "kind_of=went-right", "belongs=kit", "text=ok")).kind, "note");
});

test("AC-749-5: WHEN every record file under docs/insights/ on main is read by recordProblem THEN each still passes", () => {
  const top = join(REPO, "docs", "insights");
  let files = 0;
  for (const day of readdirSync(top)) {
    for (const name of readdirSync(join(top, day))) {
      const path = `docs/insights/${day}/${name}`;
      const bytes = readFileSync(join(REPO, path));
      assert.equal(recordProblem(path, bytes), null, path);
      const record = JSON.parse(bytes.toString("utf8"));
      assert.deepEqual(validate(record), [], path);
      files += 1;
    }
  }
  assert.ok(files > 0, "docs/insights/ holds records");
});

test("AC-749-5: WHEN a record the writer would refuse is read by validate THEN it passes: the rules apply when a record is written", () => {
  const at = "2026-11-28T10:00:00.000Z";
  const base = { v: 1, at, issue: null, pr: 40, sha: null, job: null, tool: null, model: "unknown", effort: "unknown" };
  const bare = [
    { ...base, kind: "review", round: 1, verdict: "pass", must: 0, nice: 0 },
    { ...base, kind: "check", state: "success", commands: [{ name: "npm test", result: "pass", seconds: 4 }], failed_step: null },
    { ...base, kind: "job", job: "review-code", pr: null, outcome: "finished" },
  ];
  for (const r of bare) {
    assert.deepEqual(validate(r), [], r.kind);
    assert.ok(writeProblems(r).length > 0, `${r.kind}: the writer refuses it`);
    assert.ok(parseLine(`<!-- onrails-insights ${JSON.stringify(r)} -->`), `${r.kind}: parseLine still reads it`);
  }
  assert.deepEqual(writeProblems({ ...base, kind: "job", job: "build", outcome: "finished" }), []);
  assert.deepEqual(writeProblems({ ...bare[2], source: "board" }), [], "a board record is the board's own");
});

test("AC-749-6: WHEN the pr-review and pr-security skills' printed job commands are run with their placeholders filled THEN each prints", () => {
  const fake = { pr: "40", sha: SHA, model: "opus", effort: "low", tool: "claude-code", "usage-before": "unknown", "usage-after": "unknown", "usage-from": "get_session", started: "2026-11-28T09:00:00Z" };
  let ran = 0;
  for (const name of ["pr-review", "pr-security"]) {
    const found = [...skill(name).matchAll(/`node \.agents\/skills\/coordinate\/scripts\/insights\.mjs (line job job=review-[^`]+)`/g)];
    assert.ok(found.length > 0, `${name} prints a review job line`);
    for (const [, cmd] of found) {
      const filled = cmd.replace(/<([^>]+)>/g, (_, p) => (p.includes("|") ? p.split("|")[0] : fake[p] ?? assert.fail(`no fake for <${p}>`)));
      const r = run(filled.split(/\s+/));
      assert.equal(r.status, 0, `${filled}: ${r.stderr}`);
      const record = parseLine(r.stdout);
      assert.equal(record.sha, SHA);
      assert.equal(record.pr, 40);
      ran += 1;
    }
  }
  assert.equal(ran, 2);
});
