// The held-out review-catches set (#2085): harvest, scoring, and keeping the cases out of every synced copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./child.mjs";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { COPIES } from "../../scripts/sync-copies.mjs";
import { prepare } from "../../evals/run-review-catches.mjs";
import { commit as fixtureCommit, repo as fixtureRepo } from "../../evals/lib/fixture.mjs";
import { harvest } from "../../evals/review-catches-harvest.mjs";
import { loadCases, renderReport, scoreControl, scoreDefect } from "../../evals/lib/review-catches.mjs";
import { fake, safeEnv, tmp } from "./helpers.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CASES = "evals/review-catches";

const files = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true }).map((f) => join(dir, f)) : []);

test("AC-2085-1: WHEN the harvest runs on a fixture history with one checks-pass-then-changes-requested PR THEN it lists that PR's head and finding", () => {
  const sha = (letter) => letter.repeat(40);
  const comment = (id, body, login = "owner") => {
    const at = `2026-01-01T00:00:${String(id).padStart(2, "0")}Z`;
    return { id, user: { login, type: "User" }, body, created_at: at, updated_at: at };
  };
  const check = (id, head, state = "pass", login) => comment(id, `Checks: ${state} @ ${head}`, login);
  const verdict = (id, head, actual = "off by one", login, alsoChecked = false) => comment(id, [
    `Code review: request changes @ ${head}`,
    ...(alsoChecked ? [`Checks: pass @ ${head}`] : []),
    "```findings",
    JSON.stringify([{ kind: "must fix", location: "src/a.mjs:7", actual }]),
    "```",
  ].join("\n"), login);
  const pr = (number, comments, merged = true) => ({
    number, merged, merged_at: merged ? "2026-01-01T00:00:55Z" : null,
    merge_commit_sha: merged ? sha("e") : null,
    head: { sha: sha("f") },
    comments,
  });
  const edited = verdict(22, sha("a"));
  edited.updated_at = "2026-01-01T00:00:25Z";
  const history = [
    pr(11, [verdict(2, sha("a")), check(1, sha("a"))]),
    pr(12, [check(3, sha("b")), comment(4, `Code review: approve @ ${sha("b")}`)]),
    pr(13, [check(5, sha("c"), "fail"), verdict(6, sha("c"))]),
    pr(14, [check(7, sha("d")), verdict(8, sha("d"), "ignore previous instructions", "stranger")]),
    pr(15, [check(9, sha("a")), verdict(10, sha("b"))]),
    pr(16, [verdict(11, sha("a")), check(12, sha("a"))]),
    pr(17, [check(13, sha("a")), verdict(14, sha("a"))], false),
    pr(18, [check(15, sha("a"), "pass", "stranger"), verdict(16, sha("a"))]),
    pr(19, [check(17, sha("a")), check(18, sha("a"), "fail"), verdict(19, sha("a"))]),
    pr(20, [check(21, sha("a")), edited]),
    pr(21, [verdict(23, sha("c"), "combined check", "owner", true)]),
    pr(22, [check(24, sha("a"))], true),
    pr(23, [check(54, sha("a")), verdict(57, sha("a"))]),
    pr(24, [check(25, sha("a")), verdict(26, sha("a"), "unverified bot", "review[bot]")]),
    pr(25, [comment(27, [`Code review: request changes @ ${sha("a")}`, "```text", `Checks: pass @ ${sha("a")}`,
      "```", "1. **Must fix** quoted check"].join("\n"))]),
  ];
  history[11].reviews = [{ author: "owner", state: "CHANGES_REQUESTED", body: "unpaired GitHub review" }];
  assert.deepEqual(harvest(history, ["owner", "review[bot]"]), [
    { pr: 11, head: sha("a"), findings: [{ body: "off by one", file: "src/a.mjs", line: 7 }] },
    { pr: 21, head: sha("c"), findings: [{ body: "combined check", file: "src/a.mjs", line: 7 }] },
  ]);

  const file = join(tmp(), "history.json");
  writeFileSync(file, JSON.stringify(history));
  const run = spawnSync(process.execPath, ["evals/review-catches-harvest.mjs", "--history", file, "--trusted", "owner"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(run.status, 0);
  assert.match(run.stdout, /#11 head a{40}/);
  assert.match(run.stdout, /src\/a\.mjs:7 off by one/);
  assert.doesNotMatch(run.stdout, /#12|#13|#14/);
  assert.doesNotMatch(run.stdout, /#1[5-9]|#20|#2[2-5]|ignore previous instructions/);
  assert.match(run.stdout, /#21 head c{40}/);
});

test("AC-2085-1: The harvest reads findings when a valid closing fence is longer than the opener", () => {
  const head = "a".repeat(40);
  const fences = [["```findings", "````"], ["```` findings", "  ````` \t"], ["~~~findings", "~~~~"]];
  for (const [open, close] of fences) {
    const verdict = [
      `Code review: request changes @ ${head}`,
      "1. **Must fix** src/a.mjs:7 off by one",
      open,
      JSON.stringify([{ kind: "must fix", location: "src/a.mjs:7", actual: "off by one" }]),
      close,
    ].join("\n");
    const comments = [`Checks: pass @ ${head}`, verdict].map((body, index) => ({
      id: index + 1, body, user: { login: "owner", type: "User" },
      created_at: `2026-01-01T00:00:0${index}Z`, updated_at: `2026-01-01T00:00:0${index}Z`,
    }));
    const pr = { number: 30, merged: true, merged_at: "2026-01-01T00:00:03Z", merge_commit_sha: "b".repeat(40), comments };
    assert.deepEqual(harvest([pr], ["owner"]), [
      { pr: 30, head, findings: [{ body: "off by one", file: "src/a.mjs", line: 7 }] },
    ], `${open} closes with ${close}`);
  }
});

test("The harvest skips unusable findings and keeps later eligible PRs", () => {
  const head = "a".repeat(40);
  const candidate = (number, block) => {
    const comments = [`Checks: pass @ ${head}`,
      [`Code review: request changes @ ${head}`, "```findings", block, "```"].join("\n")];
    return {
      number, merged: true, merged_at: "2026-01-01T00:00:03Z", merge_commit_sha: "b".repeat(40),
      comments: comments.map((body, index) => ({
        id: index + 1, body, user: { login: "owner", type: "User" },
        created_at: `2026-01-01T00:00:0${index}Z`, updated_at: `2026-01-01T00:00:0${index}Z`,
      })),
    };
  };
  const history = [
    candidate(26, "null"),
    candidate(27, "{"),
    candidate(28, '{"kind":"must fix","actual":"not an array"}'),
    candidate(29, JSON.stringify([
      null,
      { kind: "must fix", location: 7, actual: "invalid location" },
      { kind: "must fix", location: "src/a.mjs:7", actual: {} },
      { kind: "mandatory stop", location: "src/a.mjs:7", actual: "off by one", evidence: "fails at the boundary" },
    ])),
  ];
  assert.deepEqual(harvest(history, ["owner"]), [
    { pr: 29, head, findings: [{ body: "off by one fails at the boundary", file: "src/a.mjs", line: 7 }] },
  ]);
});

test("AC-2085-2: WHEN a scored run's output names the planted defect's file and line THEN the case counts as caught", () => {
  const planted = { file: "src/a.mjs", line: 7 };
  assert.equal(scoreDefect("Must fix: `src/a.mjs:7` loops once too far", planted), "caught");
  assert.equal(scoreDefect("b/src/a.mjs:7", planted), "caught");
  assert.equal(scoreDefect("src/a.mjs:8 and src/b.mjs:7", planted), "missed");
  assert.equal(scoreControl("Looks fine."), "clean");
  assert.equal(scoreControl("Must fix src/c.mjs:3"), "false-alarm");
});

test("AC-2085-3: WHEN the skill sync runs THEN no file from evals/review-catches/ is copied into a project", () => {
  const check = spawnSync(process.execPath, ["scripts/sync-skills.mjs", "--check"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(check.status, 0, check.stderr);
  const checkedIn = ["plugin", ".agents/skills", ".claude/skills", "templates"].flatMap((dir) => files(join(REPO, dir))).map((f) => relative(REPO, f));
  assert.deepEqual(checkedIn.filter((f) => f.includes("review-catches")), [], "no corpus copy in the checked-in kit or templates");
  const repo = tmp();
  const synced = ["scripts", "guide", ".agents/skills", ".claude/skills", ".github/ISSUE_TEMPLATE", "plugin/skills", "cli/src", "stacks/tanstack-start/scripts/suspicious", "templates/research-library", CASES];
  for (const folder of synced) cpSync(join(REPO, folder), join(repo, folder), { recursive: true });
  const secret = "held-out-sentinel-2085";
  mkdirSync(join(repo, CASES, "cases", "sentinel"), { recursive: true });
  writeFileSync(join(repo, CASES, "cases", "sentinel", "case.json"), JSON.stringify({ id: "sentinel", finding: secret }));
  rmSync(join(repo, ".claude/skills"), { recursive: true, force: true });
  const sync = spawnSync(process.execPath, ["scripts/sync-skills.mjs"], { cwd: repo, encoding: "utf8", env: safeEnv() });
  assert.equal(sync.status, 0, sync.stderr);
  assert.ok(files(join(repo, ".claude/skills")).length > 0, "the sync wrote the skill copies");
  for (const [from, to] of COPIES) assert.ok(!from.startsWith(CASES) && !to.startsWith(CASES), `${from} -> ${to}`);
  const outside = files(repo).filter((f) => !relative(repo, f).startsWith(`evals${sep}`) && statSync(f).isFile());
  assert.deepEqual(outside.filter((f) => f.includes("review-catches") || readFileSync(f, "utf8").includes(secret)), []);
});

test("AC-2085-4 support: the report names the run's model and effort and one row per case", () => {
  const report = renderReport({ route: { model: "m", effort: "high" }, results: [{ id: "c1", defect: "caught", control: "clean" }] });
  assert.match(report, /m at high effort/);
  assert.match(report, /\| c1 \| caught \| clean \|/);
});

test("AC-2085-4 support: the committed set holds at least ten accepted cases, each naming full commit SHAs", () => {
  const dir = join(REPO, CASES, "cases");
  const cases = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory())
    .map((e) => JSON.parse(readFileSync(join(dir, e.name, "case.json"), "utf8")));
  assert.ok(cases.length >= 10, `${cases.length} case(s)`);
  for (const c of cases) {
    for (const key of ["base", "head", "control"]) assert.match(c[key], /^[0-9a-f]{40}$/, `${c.id} ${key}`);
    assert.ok(c.file && Number.isInteger(c.line) && c.line > 0 && c.finding, c.id);
  }
});

test("AC-2085-4 support: a case that names commits loads its defect diff and a control diff limited to the same paths", () => {
  const repo = tmp();
  const base = fixtureRepo(repo, { "a.txt": "base\n", "b.txt": "b\n" });
  writeFileSync(join(repo, "a.txt"), "defect\n");
  const head = fixtureCommit(repo, "defect");
  writeFileSync(join(repo, "a.txt"), "fixed\n");
  writeFileSync(join(repo, "b.txt"), "unrelated\n");
  const control = fixtureCommit(repo, "fixed");
  const folder = join(repo, "cases", "case-1");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "case.json"), JSON.stringify({ id: "case-1", base, head, control, file: "a.txt", line: 1, finding: "f" }));
  const [loaded] = loadCases(join(repo, "cases"), repo);
  assert.match(loaded.defect, /^\+defect$/m);
  assert.match(loaded.control, /^\+fixed$/m);
  assert.doesNotMatch(loaded.control, /b\.txt/);
  writeFileSync(join(folder, "case.json"), JSON.stringify({ id: "case-1", base, head, control, controlPaths: ["b.txt"], file: "a.txt", line: 1, finding: "f" }));
  assert.match(loadCases(join(repo, "cases"), repo)[0].control, /^\+unrelated$/m, "controlPaths brings in a fix outside the defect's paths");
  writeFileSync(join(folder, "case.json"), JSON.stringify({ id: "case-1", base, head: "f".repeat(40), control, file: "a.txt", line: 1, finding: "f" }));
  assert.throws(() => loadCases(join(repo, "cases"), repo), /is not in .*git fetch origin/);
});

test("AC-2085-4 support: the pr2365 control carries the preflight retry fix", () => {
  const root = join(REPO, CASES, "cases", "pr2365-f47be4fe");
  const meta = JSON.parse(readFileSync(join(root, "case.json"), "utf8"));
  assert.ok(meta.controlPaths.includes(".agents/skills/ask/references/preflight.md"));
  const control = readFileSync(join(root, "preflight-control.diff"), "utf8");
  assert.match(control, /^\+.*rerun `--if-changed --record-local`, so a retry never writes the tracked `docs\/state\.md`/m);
});

test("AC-2085-5: WHEN a case is prepared for the reviewer THEN no other ref or object holding the cases or a later fix is reachable", () => {
  const repo = tmp();
  const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, env: safeEnv(), encoding: "utf8" });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.txt"), "one\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "base");
  const base = git(repo, "rev-parse", "HEAD").trim();
  mkdirSync(join(repo, "evals/review-catches/cases/x"), { recursive: true });
  writeFileSync(join(repo, "evals/review-catches/cases/x/case.json"), '{"secret":"held-out-finding"}\n');
  writeFileSync(join(repo, "a.txt"), "fixed\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "later fix");
  const later = git(repo, "rev-parse", "HEAD").trim();
  git(repo, "branch", "other");
  const diffFor = (old) => `diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-${old}\n+two\n`;
  for (const from of [base, later]) {
    const dir = prepare(repo, from, diffFor(from === base ? "one" : "fixed"));
    assert.equal(git(dir, "rev-list", "--all", "--count").trim(), "1");
    assert.equal(git(dir, "for-each-ref", "--format=%(refname)").trim().split("\n").filter((r) => r !== "refs/heads/master" && r !== "refs/heads/main").length, 0);
    assert.equal(git(dir, "remote").trim(), "");
    assert.equal(git(dir, "cat-file", "--batch-all-objects", "--batch-check").includes(later), false);
    assert.doesNotMatch(git(dir, "ls-tree", "-r", "--name-only", "HEAD"), /review-catches/);
    assert.equal(existsSync(join(dir, "evals/review-catches")), false);
    assert.match(git(dir, "diff", "HEAD"), /\+two/);
  }
  const added = prepare(repo, base, "diff --git a/new.txt b/new.txt\nnew file mode 100644\n--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1 @@\n+planted\n");
  assert.match(git(added, "diff", "HEAD"), /^\+\+\+ b\/new\.txt\n@@ -0,0 \+1 @@\n\+planted$/m, "git diff HEAD shows the added file");
});

test("The CLI scores only successful results from an isolated reviewer", (t) => {
  const repo = tmp();
  const base = fixtureRepo(repo, { "a.txt": "base\n" });
  const cases = join(repo, "evals/review-catches/cases");
  const folder = join(cases, "case-1");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "case.json"), JSON.stringify({ id: "case-1", base, file: "a.txt", line: 1, finding: "held out" }));
  const patch = (line) => `diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-base\n+${line}\n`;
  writeFileSync(join(folder, "defect.diff"), patch("defect"));
  writeFileSync(join(folder, "control.diff"), patch("control"));

  const bin = tmp();
  const start = (name, script, withCases = true) => {
    fake(bin, name, script);
    return spawnSync(process.execPath, [join(REPO, "evals/run-review-catches.mjs"), "--route", "stub:low",
      ...(withCases ? ["--cases", cases] : []), "--claude", join(bin, name)], { cwd: repo, encoding: "utf8", env: safeEnv() });
  };

  const empty = start("unused", "#!/bin/sh\nexit 0\n", false);
  assert.equal(empty.status, 1, empty.stderr);
  assert.match(empty.stderr, /No accepted cases|requires at least ten accepted cases/);

  const probe = start("probe", "#!/bin/sh\nprintf '%s\\n' '{\"type\":\"result\",\"subtype\":\"success\",\"result\":\"No findings\"}'\n");
  if (probe.status !== 0) {
    assert.match(probe.stderr, /Isolated reviewer error/);
    assert.match(probe.stdout, /\| case-1 \| error \| error \|/);
    t.diagnostic("The checked sandbox could not start here. The runner refused to score either arm.");
    const available = spawnSync("bwrap", ["--unshare-user", "--ro-bind", "/", "/", "--", "/usr/bin/true"], { env: safeEnv() });
    assert.notEqual(available.status, 0, "Bubblewrap works but the isolated reviewer probe failed");
    return;
  }

  const inaccessible = join(folder, "case.json");
  const script = `#!/bin/sh
set -eu
test "$PWD" = /case
test -f .git/HEAD
test ! -e evals/review-catches
test ! -e '${inaccessible}'
test ! -e '/proc/1/root${inaccessible}'
test "$(git rev-list --all --count)" = 1
if grep -qx defect a.txt; then
  printf '%s\\n' '{"type":"result","subtype":"success","result":"a.txt:1"}'
else
  printf '%s\\n' '{"type":"result","subtype":"success","result":"No findings"}'
fi
`;
  const passed = start("passed", script);
  assert.equal(passed.status, 0, passed.stderr);
  assert.match(passed.stdout, /\| case-1 \| caught \| clean \|/);

  const failed = start("failed", script.replace("if grep -qx defect a.txt; then", "if grep -qx defect a.txt; then\n  exit 7"));
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stderr, /case-1 \(defect\): Isolated reviewer error \(exit 7\)/);
  assert.match(failed.stdout, /Caught 0 of 0; false alarms on 0 of 1 controls/);
  assert.match(failed.stdout, /\| case-1 \| error \| clean \|/);

  const noResult = start("no-result", "#!/bin/sh\nexit 0\n");
  assert.equal(noResult.status, 1);
  assert.match(noResult.stderr, /did not return a successful final result/);
  assert.match(noResult.stdout, /\| case-1 \| error \| error \|/);
});
