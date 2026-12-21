// #2366: one merge predicate bound to the full head sha. headGate() is tested on its own with REST-shaped comments, and
// head-gate.mjs runs from a temp checkout of main against a fake gh, so no test calls GitHub. The skip cases replay the
// check records that let #2384 (typecheck skipped) and #2242 (a prose-only pass) through.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "./child.mjs";
import { copyGitHubTrust, fakeGh, put, tmp, unixOnly } from "./helpers.mjs";
import { REPO, SCRIPTS, SHA, git } from "./insights-land-fakes.mjs";

const { headGate, kindOf } = await import(join(REPO, SCRIPTS, "head-gate.mjs"));
const OLD = "a".repeat(40);
const AT = "2026-12-18T06:48:55Z";
const comment = (id, body, { login = "acme", edited = AT } = {}) => ({ id, user: { login, type: "User" }, created_at: AT, updated_at: edited, body });
const line = (record) => `<!-- onrails-insights ${JSON.stringify(record).replaceAll("--", "-\\u002d")} -->`;
const checkRecord = (commands, { sha = SHA, state = "success" } = {}) => line({ v: 1, kind: "check", pr: 40, sha, state,
  commands: commands.map(([name, result]) => ({ name, result, seconds: 1 })), failed_step: null, flaky_rerun: false });
const BUILD = "npm --prefix cli run bundle";
const BUILDS = [BUILD, "node scripts/sync-skills.mjs --check", "npm --prefix cli run bundle:check",
  "npm --prefix cli run versions:check", "npm --prefix cli run readme:check"].map((name) => [name, "pass"]);
const CHANGED = [".agents/skills/coordinate/scripts/head-gate.mjs", "cli/test/head-gate.test.mjs"];
const TYPECHECK = `node --check ${CHANGED[0]}`;
const checks = (commands, sha = SHA, opts) => comment(11, `Checks: pass @ ${sha}\n\nFence: none\n\n${checkRecord(commands, { sha, ...opts })}`, opts);
const PASSED = [...BUILDS, ...CHANGED.map((file) => [`node --check ${file}`, "pass"])];
const approve = (sha = SHA, must = 0, opts) => comment(12, `Code review: approve @ ${sha}\n\n${line({ v: 1, kind: "review", pr: 40, sha, verdict: "pass", must })}`, opts);
const trusted = (c) => c.user.login === "acme";
const gate = (comments, head = SHA) => headGate({ pr: 40, sha: SHA, head, comments, trusted, changedFiles: CHANGED, kit: true });

test("AC-2366-1: WHEN a `Checks: pass` header's record has build or typecheck skipped THEN the predicate blocks", async (t) => {
  const cases = [
    ["typecheck skipped (the #2384 record)", [[BUILD, "pass"], ["typecheck", "skipped"]], /typecheck `typecheck` was skipped/],
    ["build skipped", [[BUILD, "skipped"], [TYPECHECK, "pass"]], /build `npm --prefix cli run bundle` was skipped/],
    ["both skipped", [[BUILD, "skipped"], ["typecheck", "skipped"]], /build .* was skipped, typecheck .* was skipped/],
    ["typecheck failed", [[BUILD, "pass"], [TYPECHECK, "fail"]], /typecheck .* was fail/],
    ["no typecheck command at all", BUILDS, /missing passing syntax checks.*head-gate\.mjs/],
  ];
  for (const [name, commands, why] of cases) {
    await t.test(name, () => {
      const reasons = gate([checks(commands), approve()]);
      assert.ok(reasons.some((r) => why.test(r)), reasons.join("\n"));
      assert.ok(reasons.some((r) => /no trusted, unedited `Checks: pass/.test(r)), "the skipped record is no pass");
    });
  }
  await t.test("a skipped step outside build and typecheck doesn't block", () => {
    assert.deepEqual(gate([checks([...PASSED, ["npm --prefix cli test", "skipped"]]), approve()]), []);
  });
  await t.test("a second, passing record can't outvote a skipped one at the same head", () => {
    const skipped = { ...checks([[BUILD, "pass"], ["typecheck", "skipped"]]), id: 13 };
    assert.match(gate([checks(PASSED), skipped, approve()]).join("\n"), /comment 13's check record .* skipped/);
  });
});

test("AC-2366-2: WHEN the pull request's head moved past the evidenced sha THEN the predicate blocks", () => {
  const reasons = headGate({ pr: 40, sha: OLD, head: SHA, comments: [checks(PASSED, OLD), approve(OLD)], trusted, changedFiles: CHANGED, kit: true });
  assert.deepEqual(reasons, [`the pull request's head is ${SHA}, not ${OLD}: evidence for an old head never counts`]);
  const stale = gate([checks(PASSED, OLD), approve(OLD)]);
  assert.match(stale.join("\n"), /no trusted, unedited `Checks: pass @ c{40}`/);
  assert.match(stale.join("\n"), /no trusted, unedited `Code review: approve @ c{40}`/);
});

test("AC-2366-3: WHEN build, typecheck and an approval are all at the exact current head THEN the predicate passes", () => {
  assert.deepEqual(gate([checks(PASSED), approve()]), []);
  const kit = ["npm --prefix cli run bundle", "node scripts/sync-skills.mjs --check", "npm --prefix cli run bundle:check",
    "npm --prefix cli run versions:check", "npm --prefix cli run readme:check"];
  assert.deepEqual(kit.map(kindOf), Array(5).fill("build"), "decision 2330-1's build commands");
  assert.equal(kindOf("node --check a.mjs b.mjs"), "typecheck");
  assert.equal(kindOf("npm --prefix cli test"), null);
});

test("AC-2366-3: a build-looking test, a missing kit step, or a missing file syntax check cannot pass", () => {
  const syntax = PASSED.slice(BUILDS.length);
  assert.equal(kindOf("node --test cli/test/build-fresh-main.test.mjs"), null);
  assert.match(gate([checks([["node --test cli/test/build-fresh-main.test.mjs", "pass"], ...syntax]), approve()]).join("\n"), /missing passing kit build steps/);
  assert.match(gate([checks([...BUILDS.slice(0, -1), ...syntax]), approve()]).join("\n"), /missing passing kit build steps.*readme:check/);
  assert.match(gate([checks([...BUILDS, [TYPECHECK, "pass"]]), approve()]).join("\n"), /missing passing syntax checks.*cli\/test\/head-gate\.test\.mjs/);
  assert.match(gate([checks([...BUILDS, [`node --check ${CHANGED.join(" ")}`, "pass"]]), approve()]).join("\n"), /missing passing syntax checks/);
});

test("AC-2366-3: a combined code review and single checks verdict can supply both kinds of evidence", () => {
  const combined = `${approve().body}\nChecks: pass @ ${SHA}\n${checkRecord(PASSED)}`;
  assert.deepEqual(gate([comment(12, combined)]), []);
  assert.match(gate([comment(12, `${combined}\nChecks: pass @ ${SHA}`)]).join("\n"), /no trusted, unedited `Checks: pass/);
});

test("AC-2366-4: WHEN the evidence is prose only, failed later, edited, outside, unreviewed or has an open finding THEN the predicate blocks", async (t) => {
  const cases = [
    ["a prose-only pass (the #2242 comment)", [comment(11, `Checks: pass @ ${SHA}\n\nBuild and typecheck passed.`), approve()], /no trusted, unedited `Checks: pass/],
    ["a later Checks: fail", [checks(PASSED), approve(), comment(14, `Checks: fail @ ${SHA}\n- build failed`)], /comment 14 says Checks: fail/],
    ["a later failed check record", [checks(PASSED), approve(), comment(14, `Rerun\n${checkRecord([[BUILD, "fail"], [TYPECHECK, "pass"]], { state: "failure" })}`)], /comment 14's check record .* state is failure/],
    ["request changes at the head", [checks(PASSED), approve(), comment(15, `Code review: request changes @ ${SHA}`)], /comment 15 requests changes/],
    ["an edited pass", [checks(PASSED, SHA, { edited: "2026-12-18T07:00:00Z" }), approve()], /no trusted, unedited `Checks: pass/],
    ["a pass from an outside account", [checks(PASSED, SHA, { login: "acme-bot" }), approve()], /no trusted, unedited `Checks: pass/],
    ["no review, a UI-only change included", [checks(PASSED)], /no trusted, unedited `Code review: approve/],
    ["an approval with a must-fix finding", [checks(PASSED), approve(SHA, 1)], /counts 1 must-fix finding/],
    ["a matching follow-up review record", [checks(PASSED), approve(), comment(16, `Review update\n${line({ v: 1, kind: "review", pr: 40, sha: SHA, verdict: "changes", must: 1 })}`)], /comment 16.*must-fix finding/],
  ];
  for (const [name, comments, why] of cases) {
    await t.test(name, () => assert.match(gate(comments).join("\n"), why));
  }
});

/** A temp checkout of main with the real coordinate and ask scripts. */
function checkout() {
  const root = tmp("onrails-head-gate-");
  git(root, "init", "-q", "-b", "main");
  cpSync(join(REPO, SCRIPTS), join(root, SCRIPTS), { recursive: true });
  copyGitHubTrust(root);
  return root;
}

function run(root, script, head, comments, extra = [], total = 4) {
  const repo = "jsmigendevelopment/onRails";
  const gh = fakeGh(tmp("onrails-head-gate-gh-"), {
    [`repos/${repo}`]: { owner: { login: "acme" } },
    [`repos/${repo}/pulls/40`]: { number: 40, head: { sha: head }, changed_files: total },
    [`repos/${repo}/pulls/40/files?per_page=100`]: [
      { filename: CHANGED[0], status: "added" }, { filename: CHANGED[1], status: "modified" },
      { filename: "deleted.mjs", status: "removed" }, { filename: "README.md", status: "modified" },
    ],
    [`repos/${repo}/issues/40/comments?per_page=100`]: comments,
  }, {}, { cwd: root });
  return spawnSync(process.execPath, [join(root, SCRIPTS, script), "40", "--repo", repo, "--sha", SHA, ...extra], { cwd: root, encoding: "utf8", env: gh.env });
}

test("AC-2366-5: WHEN head-gate.mjs runs over REST THEN it exits 0 only at the exact head with passing evidence", unixOnly, () => {
  const root = checkout();
  const ok = run(root, "head-gate.mjs", SHA, [checks(PASSED), approve()]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const moved = run(root, "head-gate.mjs", OLD, [checks(PASSED), approve()]);
  assert.equal(moved.status, 1, moved.stdout + moved.stderr);
  assert.match(moved.stdout, /head is a{40}, not c{40}/);
  const skipped = run(root, "head-gate.mjs", SHA, [checks([[BUILD, "pass"], ["typecheck", "skipped"]]), approve()]);
  assert.equal(skipped.status, 1, skipped.stdout + skipped.stderr);
  const truncated = run(root, "head-gate.mjs", SHA, [checks(PASSED), approve()], [], 5);
  assert.equal(truncated.status, 1, truncated.stdout + truncated.stderr);
  assert.match(truncated.stdout, /listed 4 of 5 changed files/);
});

test("AC-2366-6: WHEN missing-records.mjs --after-gate runs THEN head-gate.mjs is one of its checks, and its failure fails the run", unixOnly, () => {
  const root = checkout();
  for (const name of ["own-branch.mjs", "pr-size.mjs", "evidence.mjs", "pr-rules.mjs", "agent-files.mjs", "insights.mjs", "merge-hold.mjs"]) {
    put(root, `${SCRIPTS}/${name}`, "process.exitCode = 0;\n");
  }
  const blocked = run(root, "missing-records.mjs", SHA, [checks([[BUILD, "pass"], ["typecheck", "skipped"]]), approve()], ["--after-gate"]);
  assert.equal(blocked.status, 1, blocked.stdout + blocked.stderr);
  assert.match(blocked.stdout, /^- head-gate\.mjs: FAIL \(exit 1\)/m);
  const ok = run(root, "missing-records.mjs", SHA, [checks(PASSED), approve()], ["--after-gate"]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /^- head-gate\.mjs: pass \(exit 0\)/m);
  assert.ok(readFileSync(join(REPO, SCRIPTS, "missing-records.mjs"), "utf8").includes("head-gate.mjs"));
});

test("AC-2457-4: WHEN the predicate runs with checks off THEN it reads the review, request-changes and conflicts, never a check result", async (t) => {
  const review = (comments, head = SHA, mergeable) => headGate({ pr: 40, sha: SHA, head, comments, trusted, changedFiles: CHANGED, kit: true, checks: false, mergeable });
  await t.test("an approval alone merges, with no check record or a failing one", () => {
    assert.deepEqual(review([approve()]), []);
    assert.deepEqual(review([comment(13, `Checks: fail @ ${SHA}\n${checkRecord([[BUILD, "fail"]], { state: "failure" })}`), approve()]), []);
  });
  await t.test("no approval, a request for changes, a must-fix record, an old head or a conflict blocks", () => {
    assert.match(review([]).join("\n"), /no trusted, unedited `Code review: approve/);
    assert.match(review([approve(), comment(14, `Code review: request changes @ ${SHA}`)]).join("\n"), /comment 14 requests changes/);
    assert.match(review([approve(SHA, 2)]).join("\n"), /counts 2 must-fix/);
    assert.match(review([approve()], OLD).join("\n"), /head is a{40}, not/);
    assert.match(review([approve()], SHA, false).join("\n"), /merge conflict/);
    assert.match(review([approve(SHA, 0, { login: "stranger" })]).join("\n"), /no trusted, unedited `Code review: approve/);
  });
  await t.test("the reasons never name a check", () => {
    const reasons = review([comment(13, `Checks: fail @ ${SHA}`)], OLD, false).join("\n");
    assert.doesNotMatch(reasons, /Checks:|check record|build|typecheck/);
  });
});

test("AC-3619-4: WHEN the current adapter runs in audit mode THEN ordinary decisions remain unchanged and check results cannot introduce a new merge gate", async (t) => {
  const { forgeDecision } = await import(join(REPO, SCRIPTS, "forge-evidence.mjs"));
  const APP = "acme/app";
  const BASE = "b".repeat(40);
  const input = (reviews, evidence = [], mergeable = true) => ({ version: 1, repository: APP, change: 40, head: SHA, base: BASE, mergeable, reviews, evidence });
  const ok = { reviewer: "acme", verdict: "approve", revision: SHA };
  const failing = [{ command: "npm run build", result: "fail", revision: SHA, base: BASE }, { command: "npm run typecheck", result: "skipped", revision: SHA, base: BASE }];
  const byLogin = (login) => login === "acme";
  const audit = (i) => forgeDecision(i, { trusted: byLogin, mode: "audit" });
  const direct = (comments, mergeable = true) => headGate({ pr: 40, sha: SHA, head: SHA, comments, trusted, kit: false, checks: false, mergeable });
  await t.test("an approval merges in audit mode with no checks, failing checks or skipped checks", () => {
    assert.deepEqual(audit(input([ok])), { merge: true, codes: [], reasons: [] });
    assert.deepEqual(audit(input([ok], failing)), { merge: true, codes: [], reasons: [] });
  });
  await t.test("the normalized decision matches the predicate run directly on the same review", () => {
    assert.deepEqual(audit(input([ok])).reasons, direct([approve()]));
    assert.deepEqual(audit(input([])).reasons, direct([]));
    assert.deepEqual(audit(input([ok], [], false)).reasons, direct([approve()], false));
  });
  await t.test("its reasons never name a check, whatever the evidence says", () => {
    const reasons = audit(input([{ ...ok, verdict: "request-changes" }], failing, false)).reasons.join("\n");
    assert.doesNotMatch(reasons, /Checks:|check record|build|typecheck/);
  });
  await t.test("gate mode, and any mode it doesn't know, still reads the checks", () => {
    for (const mode of ["gate", undefined, "AUDIT", "off"]) {
      assert.equal(forgeDecision(input([ok], failing), { trusted: byLogin, mode }).merge, false, String(mode));
    }
  });
});
