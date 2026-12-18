// #1962: merge.mjs's records path. Main's own `insights.mjs land --verify <pr>` alone picks it: exit 0 with exactly
// --sha printed. Then the shared head gate and merge-hold.mjs must pass before the same pinned REST merge.
// Two set-ups, neither calling GitHub:
// - fixture(): a temp checkout of main with the real merge.mjs and fakes for land --verify, missing-records and
//   merge-hold, each run as plan.json says and logged, for the exact answers land --verify can give;
// - setup() from insights-land-fakes.mjs: a bare remote and the real land --verify, for real branches (#1942's shape).
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "./child.mjs";
import { copyGitHubTrust, fakeGh, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { JOB, ME, ME_ID, OLD, REPO, REVIEW, SCRIPTS, branch, git, json, pathOf, pullOf, put, setup } from "./insights-land-fakes.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const { toLine } = await import(join(REPO, SCRIPTS, "insights-record.mjs"));

// #1942, the live example: a records-only pull request from `land`, used here only as fake data.
const LIVE_PR = 1942;
const OTHER = "f".repeat(40);
const MERGED = "d".repeat(40);
const TREE = "e".repeat(40);
const GIT_ENV = {
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "loop", GIT_AUTHOR_EMAIL: "loop@example.invalid", GIT_COMMITTER_NAME: "loop", GIT_COMMITTER_EMAIL: "loop@example.invalid",
};
// A fake check: logs its name and arguments, prints plan[name].out and exits plan[name].status.
const STEP = (name) => `import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
appendFileSync(join(here, "steps.log"), JSON.stringify(["${name}", ...process.argv.slice(2)]) + "\\n");
const plan = JSON.parse(readFileSync(join(here, "plan.json"), "utf8"))["${name}"] ?? {};
process.stdout.write(plan.out ?? "");
process.exitCode = plan.status ?? 0;
`;

/** A comment as REST gives it: `login` wrote `body`, unedited unless `updated` differs from `created`. */
const comment = (id, login, body, created = "2026-12-12T06:10:00Z", updated = created) =>
  ({ id, user: { login, type: "User" }, created_at: created, updated_at: updated, body });
function gate(pr, login, sha, typecheck = "pass") {
  const checks = toLine({
    v: 1, kind: "check", pr, sha, state: "success",
    commands: [
      { name: "npm run build", result: "pass", seconds: 1 },
      { name: "npm run typecheck", result: typecheck, seconds: 1 },
    ],
  });
  return comment(7646405010, login, `Checks: pass @ ${sha}\nFence: records only\n- node --test: pass\n${checks}`);
}

const approve = (login, sha) => comment(7646405011, login, `Code review: approve @ ${sha}`);
const passing = (pr, login, sha) => [gate(pr, login, sha), approve(login, sha)];

/** The REST answers merge.mjs needs for #pr at sha: its comments, the merge call and the two trees. */
const rest = (pr, sha, comments, over = {}) => ({
  [`repos/acme/app/issues/${pr}/comments?per_page=100`]: comments,
  [`repos/acme/app/pulls/${pr}/merge`]: { sha: MERGED, merged: true, message: "Pull Request successfully merged" },
  "repos/acme/app/commits/main": { sha: MERGED, commit: { tree: { sha: TREE } } },
  [`repos/acme/app/commits/${sha}`]: { sha, commit: { tree: { sha: TREE } } },
  ...over,
});

/** Runs merge.mjs from `dir` with plan.json = `plan`, against `answers`. Returns the result, its steps and gh calls. */
function runMerge(dir, pr, sha, answers, plan, { args = [], env = {} } = {}) {
  const scripts = join(dir, SCRIPTS);
  rmSync(join(scripts, "steps.log"), { force: true });
  put(scripts, "plan.json", JSON.stringify(plan));
  const gh = fakeGh(tmp("onrails-merge-records-gh-"), answers, { ...GIT_ENV, HOME: dir, ONRAILS_TRUSTED_ACCOUNTS: "", ...env }, { cwd: dir });
  const r = spawnSync(process.execPath, [join(scripts, "merge.mjs"), String(pr), "--repo", "acme/app", "--sha", sha, ...args], { cwd: dir, encoding: "utf8", env: gh.env });
  const log = join(scripts, "steps.log");
  const steps = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  return { ...r, out: r.stdout + r.stderr, steps, calls: gh.calls().split("\n").filter(Boolean) };
}

// #2457: these tests cover the opt-in checks gate; the audit default is in merge.test.mjs and below.
// The profile's other tables are read through prose-toml.mjs, so the copy needs it too.
const TOML = ".agents/skills/writing-for-people/scripts/prose-toml.mjs";
function gateMode(dir) {
  put(dir, "docs/profile.toml", '[gates]\nmode = "gate"\n');
  put(dir, TOML, readFileSync(join(REPO, TOML), "utf8"));
}

/**
 * A temp checkout of main: the real coordinate and ask scripts, with land --verify, missing-records and merge-hold
 * faked. `head` is a real records commit one past refs/remotes/origin/main, so the records path's merge-base check
 * reads one base, as it would after the real land --verify's fetch.
 */
function fixture() {
  const dir = tmp("onrails-merge-records-");
  git(dir, "init", "-q", "-b", "main");
  put(dir, "README.md", "app\n");
  git(dir, "add", "README.md");
  git(dir, "commit", "-q", "-m", "main");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  put(dir, pathOf(JOB), json(JOB));
  git(dir, "add", pathOf(JOB));
  git(dir, "commit", "-q", "-m", "records");
  const head = git(dir, "rev-parse", "HEAD");
  cpSync(join(REPO, SCRIPTS), join(dir, SCRIPTS), { recursive: true });
  copyGitHubTrust(dir);
  put(dir, `${SCRIPTS}/insights.mjs`, STEP("insights.mjs"));
  for (const name of ["missing-records.mjs", "merge-hold.mjs"]) put(dir, `${SCRIPTS}/${name}`, STEP(name));
  gateMode(dir);
  return { dir, head };
}

/** The real land --verify in setup()'s clone; missing-records and merge-hold faked, as in fixture(). */
function real() {
  const s = setup();
  for (const name of ["missing-records.mjs", "merge-hold.mjs"]) put(s.dir, `${SCRIPTS}/${name}`, STEP(name));
  gateMode(s.dir);
  return s;
}
const realRest = (pr, pull, comments, over) => ({
  user: { login: ME, id: ME_ID }, "repos/acme/app": { owner: { login: ME } }, [`repos/acme/app/pulls/${pr}`]: pull, ...rest(pr, pull.head.sha, comments, over),
});

const verified = (sha) => ({ "insights.mjs": { status: 0, out: `${sha}\n` } });
const mergeCalls = (r) => r.calls.filter((line) => line.endsWith("/merge"));
const pinned = (pr, sha) => `api --method PUT -f merge_method=squash -f sha=${sha} repos/acme/app/pulls/${pr}/merge`;
const names = (r) => r.steps.map(([name]) => name);
const GOOD = { [pathOf(REVIEW)]: json(REVIEW), [pathOf(JOB)]: json(JOB) };

test("AC-1962-1: WHEN land --verify exits 0 at --sha on a records-only PR with a Checks: pass comment THEN merge.mjs makes the pinned REST merge call, without own-branch, evidence or has-records", unixOnly, () => {
  const { dir, head } = fixture();
  const answers = { "repos/acme/app": { owner: { login: "acme" } }, ...rest(LIVE_PR, head, passing(LIVE_PR, "acme", head)) };
  const r = runMerge(dir, LIVE_PR, head, answers, verified(head), { args: ["--coordination", "1228"] });
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.steps, [["insights.mjs", "land", "--verify", "1942", "--repo", "acme/app"], ["merge-hold.mjs", "1942", "--repo", "acme/app", "--coordination", "1228"]]);
  assert.deepEqual(mergeCalls(r), [pinned(LIVE_PR, head)]);
  assert.ok(r.calls.every((line) => !/graphql/i.test(line) && !line.endsWith(`pulls/${LIVE_PR}`)), `reads no pull request field itself: ${r.calls.join("\n")}`);
  assert.match(r.out, /records path: land --verify verified #1942/);
  assert.match(r.out, new RegExp(`main's tree ${TREE} equals the head's tree`));

  // An approved account's gate comment counts too; the same login without the approval doesn't.
  const helper = { "repos/acme/app": { owner: { login: "acme" } }, ...rest(LIVE_PR, head, [gate(LIVE_PR, "gate-helper", head), approve("acme", head)]) };
  assert.equal(runMerge(dir, LIVE_PR, head, helper, verified(head), { env: { ONRAILS_TRUSTED_ACCOUNTS: "gate-helper" } }).status, 0);
  assert.equal(runMerge(dir, LIVE_PR, head, helper, verified(head)).status, 1);

  // The same with the real land --verify, on a branch shaped like #1942's.
  const { dir: main, seed } = real();
  const ref = "chore/insights-2026-12-12-0600";
  const sha = branch(seed, ref, GOOD);
  const e2e = runMerge(main, LIVE_PR, sha, realRest(LIVE_PR, pullOf(LIVE_PR, ref, sha), passing(LIVE_PR, ME, sha)), {});
  assert.equal(e2e.status, 0, e2e.out);
  assert.deepEqual(names(e2e), ["merge-hold.mjs"], "no missing-records run");
  assert.deepEqual(mergeCalls(e2e), [pinned(LIVE_PR, sha)]);
});

test("AC-1962-2: WHEN the PR also changes, renames or deletes a file outside the records folders THEN merge.mjs runs the code-PR checks and never takes the records path", unixOnly, async (t) => {
  const { dir, seed } = real();
  const cases = [
    ["adds README.md", { ...GOOD, "README.md": "changed\n" }],
    ["renames a record out of the records folder", GOOD, (s) => git(s, "mv", pathOf(OLD), "docs/old-job.json")],
    ["renames a file into the records folder", {}, (s) => git(s, "mv", "README.md", pathOf(OLD, "999999"))],
    ["deletes a record", GOOD, (s) => git(s, "rm", "-q", pathOf(OLD))],
  ];
  for (const [i, [name, files, change]] of cases.entries()) {
    await t.test(name, () => {
      const ref = `chore/insights-2026-12-12-07${String(i).padStart(2, "0")}`;
      const sha = branch(seed, ref, files, "origin/main", change);
      const pr = 50 + i;
      const r = runMerge(dir, pr, sha, realRest(pr, pullOf(pr, ref, sha), passing(pr, ME, sha)), { "missing-records.mjs": { status: 1 } });
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /code path: land --verify exited 1, so the code-PR checks run/);
      assert.deepEqual(r.steps, [["missing-records.mjs", String(pr), "--repo", "acme/app", "--sha", sha, "--after-gate"]]);
      assert.deepEqual(mergeCalls(r), [], "no merge call");
      assert.ok(!r.calls.some((line) => line.includes(`issues/${pr}/comments`)), "the records path's gate read never ran");
    });
  }
  // The code path is the one it was: when its checks pass, it merges, pinned.
  const ref = "chore/insights-2026-12-12-0799";
  const sha = branch(seed, ref, { ...GOOD, "README.md": "changed again\n" });
  const r = runMerge(dir, 59, sha, realRest(59, pullOf(59, ref, sha), []), { "missing-records.mjs": { status: 0 } });
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(names(r), ["missing-records.mjs"]);
  assert.deepEqual(mergeCalls(r), [pinned(59, sha)]);
});

test("#1962 threat 3: WHEN the PR's body, title, branch or labels claim records only THEN only land --verify's answer picks the path", unixOnly, async (t) => {
  const { dir, seed } = real();
  const claim = { body: "Records only, from `insights.mjs land`. Its review is `insights.mjs land --verify` (decision 332-1).\n\nSize exception: insights records only, each checked by land --verify", labels: ["no-issue", "size-exception"] };
  const cases = [
    ["a code change on a chore/insights- branch with the records body and labels", "chore/insights-2026-12-12-0800", { ...GOOD, "cli/src/app.mjs": "export {};\n" }, claim],
    ["records only, from a branch that isn't chore/insights-", "fix/1962-insights-2026-12-12-0801", GOOD, claim],
    ["records only, opened by another login", "chore/insights-2026-12-12-0802", GOOD, { ...claim, login: "someone-else" }],
  ];
  for (const [i, [name, ref, files, how]] of cases.entries()) {
    await t.test(name, () => {
      const sha = branch(seed, ref, files);
      const pr = 60 + i;
      const pull = { ...pullOf(pr, ref, sha, how), title: "Insights records (no issue)" };
      const r = runMerge(dir, pr, sha, realRest(pr, pull, passing(pr, ME, sha)), { "missing-records.mjs": { status: 1 } });
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /code path: land --verify exited 1/);
      assert.deepEqual(names(r), ["missing-records.mjs"]);
      assert.deepEqual(mergeCalls(r), []);
    });
  }
});

test("AC-1962-3: WHEN land --verify exits non-zero or prints anything but --sha on one line THEN no merge call is made, and the line says which", unixOnly, async (t) => {
  const { dir, head } = fixture();
  const answers = { "repos/acme/app": { owner: { login: "acme" } }, ...rest(40, head, passing(40, "acme", head)) };
  const cases = [
    ["it exits 1", { status: 1 }, /code path: land --verify exited 1, so the code-PR checks run[\s\S]*missing-records\.mjs --after-gate exited 1/, ["insights.mjs", "missing-records.mjs"]],
    ["it exits 2", { status: 2 }, /code path: land --verify exited 2[\s\S]*not merged: missing-records/, ["insights.mjs", "missing-records.mjs"]],
    ["it prints nothing", { status: 0, out: "" }, /not merged: land --verify exited 0 but printed no head sha/, ["insights.mjs"]],
    ["it prints another sha", { status: 0, out: `${OTHER}\n` }, new RegExp(`not merged: land --verify verified head ${OTHER}, not --sha ${head}`), ["insights.mjs"]],
    ["it prints extra lines", { status: 0, out: `${head}\n${head}\n` }, /printed 2 lines, not one head sha/, ["insights.mjs"]],
    ["it prints a blank line after the sha", { status: 0, out: `${head}\n\n` }, /printed 2 lines, not one head sha/, ["insights.mjs"]],
    ["it prints text after the sha", { status: 0, out: `${head} ok\n` }, /printed something other than a head sha/, ["insights.mjs"]],
  ];
  for (const [name, verify, why, steps] of cases) {
    await t.test(name, () => {
      const r = runMerge(dir, 40, head, answers, { "insights.mjs": verify, "missing-records.mjs": { status: 1 } });
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, why);
      assert.deepEqual(names(r), steps);
      assert.deepEqual(mergeCalls(r), [], "no merge call");
    });
  }
});

test("AC-1962-3: WHEN the gate's Checks: pass @ <sha> comment is missing, edited, for another sha, untrusted or beaten by a fail THEN no merge call is made, and the line says which", unixOnly, async (t) => {
  const { dir, head } = fixture();
  const checked = gate(40, "acme", head);
  const approved = approve("acme", head);
  const missingChecks = /no trusted, unedited `Checks: pass @ /;
  const cases = [
    ["no comment", [], missingChecks],
    ["an edited one", [{ ...checked, id: 1, updated_at: "2026-12-12T06:20:00Z" }, approved], /comment 1 has that line but was edited/],
    ["one for another sha", [gate(40, "acme", OTHER), approved], missingChecks],
    ["one from an untrusted account", [gate(40, "stranger", head), approved], missingChecks],
    ["a look-alike of the owner", [gate(40, "acme-", head), approved], missingChecks],
    ["a saved pass's line", [{ ...checked, body: checked.body.replace(head, `${head} (saved pass)`) }, approved], missingChecks],
    ["the line, but not first", [{ ...checked, body: `Records PR.\n${checked.body}` }, approved], missingChecks],
    ["a later fail at the sha", [checked, approved, comment(4, "acme", `Code review: request changes @ ${head}\nChecks: fail @ ${head}`)], /trusted comment 4 says Checks: fail @ /],
    ["a valid pass without approval", [checked], /no trusted, unedited `Code review: approve @ /],
    ["comments that can't be read", { ghError: "gh: Server Error (HTTP 502)" }, /couldn't read #40's comments.*Server Error/],
  ];
  for (const [name, comments, why] of cases) {
    await t.test(name, () => {
      const answers = { "repos/acme/app": { owner: { login: "acme" } }, ...rest(40, head, comments) };
      const r = runMerge(dir, 40, head, answers, verified(head));
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /not merged: records path: /);
      assert.match(r.out, why);
      assert.deepEqual(names(r), ["insights.mjs"], "no merge-hold, no missing-records");
      assert.deepEqual(mergeCalls(r), []);
    });
  }
  // An outside comment that says fail is never read: the trusted pass stands.
  const answers = { "repos/acme/app": { owner: { login: "acme" } }, ...rest(40, head, [...passing(40, "acme", head), comment(5, "stranger", `Checks: fail @ ${head}`)]) };
  assert.equal(runMerge(dir, 40, head, answers, verified(head)).status, 0);
});

test("AC-2366-1: WHEN the verified records path reports typecheck skipped THEN it refuses despite the pass header", unixOnly, () => {
  const { dir, head } = fixture();
  const pr = 40;
  const comments = [gate(pr, "acme", head, "skipped"), approve("acme", head)];
  const answers = { "repos/acme/app": { owner: { login: "acme" } }, ...rest(pr, head, comments) };
  const r = runMerge(dir, pr, head, answers, verified(head));
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /typecheck `npm run typecheck` was skipped/);
  assert.deepEqual(mergeCalls(r), []);
});

test("#1962 threat 2: WHEN a hold stands, or the head moves after land --verify THEN the records path makes no merge, or only the pinned call GitHub refuses", unixOnly, () => {
  const { dir, head } = fixture();
  const answers = (over) => ({ "repos/acme/app": { owner: { login: "acme" } }, ...rest(40, head, passing(40, "acme", head), over) });
  const held = runMerge(dir, 40, head, answers(), { ...verified(head), "merge-hold.mjs": { status: 1, out: "HOLD: comment 7001\n" } });
  assert.equal(held.status, 1, held.out);
  assert.match(held.out, /not merged: records path: merge-hold\.mjs exited 1/);
  assert.deepEqual(mergeCalls(held), []);

  const moved = runMerge(dir, 40, head, answers({ "repos/acme/app/pulls/40/merge": { ghError: "gh: Head branch was modified. Review and try the merge again. (HTTP 409)" } }), verified(head));
  assert.equal(moved.status, 1, moved.out);
  assert.match(moved.out, /merge call failed: gh: Head branch was modified/);
  assert.deepEqual(mergeCalls(moved), [pinned(40, head)], "one call, pinned to the verified sha");

  // A push after the gate: GitHub's head is newer than --sha, so the real land --verify prints the new head.
  const { dir: main, seed } = real();
  const ref = "chore/insights-2026-12-12-0900";
  const first = branch(seed, ref, { [pathOf(REVIEW)]: json(REVIEW) });
  const now = branch(seed, ref, { [pathOf(JOB)]: json(JOB) }, first);
  const r = runMerge(main, 70, first, realRest(70, pullOf(70, ref, now), passing(70, ME, first)), {});
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, new RegExp(`land --verify verified head ${now}, not --sha ${first}`));
  assert.deepEqual(r.steps, [], "no other check ran");
  assert.deepEqual(mergeCalls(r), []);
});

/**
 * A head that merges both sides of a merge on main (a criss-cross): main gets a merge of side-a and side-b, and the head
 * has parents side-a and side-b, the tree of the base `git merge-base` picks, plus one record. Returns its sha, pushed.
 */
function crissCross(seed, ref) {
  const side = (name, path) => branch(seed, name, { [path]: `${name}\n` });
  const a = side("side-a", "cli/a.txt");
  const b = side("side-b", "cli/b.txt");
  git(seed, "checkout", "-q", "-B", "main", a);
  git(seed, "merge", "-q", "--no-ff", "-m", "merge side-b", b);
  git(seed, "push", "-q", "origin", "HEAD:main");
  const picked = git(seed, "merge-base", "HEAD", git(seed, "commit-tree", `${a}^{tree}`, "-p", a, "-p", b, "-m", "probe"));
  git(seed, "checkout", "-q", "-B", ref, picked);
  put(seed, pathOf(JOB), json(JOB));
  git(seed, "add", "-A");
  const head = git(seed, "commit-tree", git(seed, "write-tree"), "-p", a, "-p", b, "-m", ref);
  git(seed, "push", "-q", "origin", `${head}:refs/heads/${ref}`);
  return head;
}

test("#1962 threat 1: WHEN land --verify passes a head with two merge bases, or with a merge commit main lacks THEN the records path refuses with no merge call, and the line says which", unixOnly, async (t) => {
  await t.test("two merge bases: GitHub's merge would also drop a file land --verify never saw", () => {
    const { dir, seed } = real();
    const ref = "chore/insights-2026-12-12-1000";
    const sha = crissCross(seed, ref);
    git(dir, "fetch", "-q", "origin", "+refs/heads/main:refs/remotes/origin/main", `refs/heads/${ref}`);
    const merged = git(dir, "merge-tree", "--write-tree", "refs/remotes/origin/main", sha).split("\n")[0];
    assert.notEqual(git(dir, "diff", "--name-only", "refs/remotes/origin/main", merged, "--", "cli"), "", "the shape is real: the merge changes cli/");
    const r = runMerge(dir, 80, sha, realRest(80, pullOf(80, ref, sha), passing(80, ME, sha)), {});
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /records path: land --verify verified #80/, "the real land --verify passed it");
    assert.match(r.out, new RegExp(`not merged: records path: main and ${sha} have 2 merge bases, not one, so no merge call was made`));
    assert.deepEqual(r.steps, [], "no merge-hold, no missing-records");
    assert.ok(!r.calls.some((line) => line.includes("issues/80/comments")), "refused before the gate read");
    assert.deepEqual(mergeCalls(r), []);
  });
  await t.test("one merge base, but a merge commit main lacks", () => {
    const { dir, seed } = real();
    const ref = "chore/insights-2026-12-12-1001";
    const side = branch(seed, "side-records", GOOD);
    const head = git(seed, "commit-tree", `${side}^{tree}`, "-p", "origin/main", "-p", side, "-m", ref);
    git(seed, "push", "-q", "origin", `${head}:refs/heads/${ref}`);
    const r = runMerge(dir, 81, head, realRest(81, pullOf(81, ref, head), passing(81, ME, head)), {});
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, new RegExp(`not merged: records path: ${head} brings 1 merge commit\\(s\\) main doesn't have, first ${head}`));
    assert.deepEqual(r.steps, []);
    assert.deepEqual(mergeCalls(r), []);
  });
});

test("AC-1962-4: WHEN a code PR runs through merge.mjs THEN the existing merge and missing-records tests pass unedited", unixOnly, () => {
  const files = ["merge.test.mjs", "missing-records.test.mjs"].map((f) => join(REPO, "cli/test", f));
  assert.ok(files.every(existsSync), "the existing test files are there");
  // Without NODE_TEST_CONTEXT unset, a `node --test` started inside a test file skips its files and passes with none run.
  const r = spawnSync(process.execPath, ["--require", join(REPO, "cli/test/safe-path-preload.mjs"), "--test", "--test-reporter=tap", ...files],
    { cwd: join(REPO, "cli"), encoding: "utf8", env: safeEnv({ NODE_TEST_CONTEXT: undefined }), timeout: 300_000 });
  assert.equal(r.status, 0, r.stdout.slice(-4000) + r.stderr.slice(-2000));
  const count = (name) => Number(new RegExp(`^# ${name} (\\d+)$`, "m").exec(r.stdout)?.[1]);
  assert.ok(count("pass") > 20, `the files' tests ran: ${r.stdout.slice(-400)}`);
  assert.equal(count("fail"), 0);
});

test("AC-1962-5: WHEN coordinate/SKILL.md step 10 is read THEN its records route names merge.mjs and no longer --match-head-commit", () => {
  const text = coordinateText();
  const line = text.split("\n").find((l) => l.startsWith("    - **land the records**"));
  assert.ok(line, "step 10's land line is there");
  assert.ok(line.includes("`node .agents/skills/coordinate/scripts/merge.mjs <records pr> --repo <owner>/<repo> --sha <sha>`"), line);
  assert.doesNotMatch(line, /--match-head-commit|gh pr merge/);
});
