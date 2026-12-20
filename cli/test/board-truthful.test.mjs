// #1135: `/back` shows the board truthfully and never damages it. The board says when no event feeds it, a print
// writes nothing, a write never lands in the checkout, an unsafe snapshot is skipped, and a failed fetch keeps the rows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const BOARD = join(REPO, ".agents/skills/coordinate/scripts/board.mjs");
const BACK = readFileSync(join(REPO, ".agents/skills/back/SKILL.md"), "utf8");
const NOW = "2026-12-02T12:00:00Z";
const PRS = [{ number: 5, title: "Fix five", url: "https://github.com/acme/app/pull/5", headRefName: "feat/4-work", author: { login: "me" }, labels: [], isDraft: false, updatedAt: NOW }];
const ISSUES = [{ number: 4, title: "Issue four", url: "https://github.com/acme/app/issues/4", labels: [{ name: "needs-human" }], updatedAt: NOW, body: "", comments: [] }];

/** A git checkout, a separate home (so the board's folder is outside it), and the two fetched lists in a third folder. */
function setup() {
  const checkout = tmp("onrails-co-"), home = tmp("onrails-home-"), cache = tmp("onrails-cache-");
  execFileSync("git", ["-C", checkout, "init", "-q", "-b", "main"], { env: safeEnv() });
  writeFileSync(join(cache, "issues.json"), JSON.stringify(ISSUES));
  writeFileSync(join(cache, "prs.json"), JSON.stringify(PRS));
  return { checkout, home, cache, boards: join(home, ".onrails", "boards") };
}
const run = (s, args, env = {}) => spawnSync(process.execPath, [BOARD, ...args, "--project", "app"], {
  cwd: s.checkout, encoding: "utf8",
  env: safeEnv({ HOME: s.home, USERPROFILE: s.home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOW: NOW, TZ: "UTC", ...env }),
});
const lists = (s) => ["--github", join(s.cache, "issues.json"), "--github", join(s.cache, "prs.json")];

test("AC-1135-1: WHEN no board events exist THEN /back says the board is not fed, instead of showing an empty board", () => {
  const s = setup();
  const r = run(s, ["render", "--print"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /The board is not fed/);
  const fed = run(s, ["event", "started", "issue=4", "title=Four"]);
  assert.equal(fed.status, 0, fed.stderr);
  assert.doesNotMatch(run(s, ["render", "--print"]).stdout, /not fed/);
});

test("AC-1135-2: WHEN /back renders the board with --print THEN it writes no file", () => {
  const s = setup();
  const r = run(s, ["render", "--print", ...lists(s)]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /issues\/4\b/);
  assert.equal(existsSync(join(s.home, ".onrails")), false, "no board folder, board file or snapshot was made");
  assert.deepEqual(readdirSync(s.checkout).filter((f) => f !== ".git"), []);
});

test("AC-1135-2: WHEN a render that writes has a destination inside the checkout, even through a link, THEN it refuses and writes nothing", () => {
  const s = setup();
  const inside = join(s.checkout, "boards");
  const viaLink = join(tmp("onrails-link-"), "boards");
  symlinkSync(s.checkout, viaLink);
  for (const dir of [inside, viaLink]) {
    profile(s, dir);
    const r = run(s, ["render", ...lists(s)]);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /inside the checkout/);
    assert.deepEqual(readdirSync(s.checkout).filter((f) => f !== ".git"), [], "nothing was written into the checkout");
  }
});

/** Points `[board] dir` at a folder, through the home profile. */
function profile(s, dir) {
  mkdirSync(join(s.home, ".onrails"), { recursive: true });
  writeFileSync(join(s.home, ".onrails", "profile.toml"), `[board]\ndir = "${dir}"\n`);
}

test("AC-1135-3: WHEN the snapshot's destination is a directory or a link THEN it is skipped with a note on stderr and the rows still print with exit 0", () => {
  for (const make of ["directory", "link"]) {
    const s = setup();
    mkdirSync(s.boards, { recursive: true });
    const target = join(s.boards, "app.github.json");
    const victim = join(s.checkout, "tracked.json");
    writeFileSync(victim, "keep\n");
    if (make === "directory") mkdirSync(target);
    else symlinkSync(victim, target);
    const r = run(s, ["rows", ...lists(s)]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /skipped the GitHub snapshot/, make);
    assert.match(r.stdout, /issues\/4\b/, make);
    assert.equal(readFileSync(victim, "utf8"), "keep\n", `${make}: the linked file is untouched`);
    assert.equal(lstatSync(target).isDirectory(), make === "directory");
  }
});

test("AC-1383-1: WHEN [board] dir is a folder inside the checkout whose name starts with `..` THEN a render that writes refuses it with exit 2 and writes nothing", () => {
  const s = setup();
  profile(s, join(s.checkout, "..boards"));
  const r = run(s, ["render", ...lists(s)]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /inside the checkout/);
  assert.deepEqual(readdirSync(s.checkout).filter((f) => f !== ".git"), [], "nothing was written into the checkout");
});

test("AC-1383-2: WHEN the snapshot's destination is a link to a file outside the checkout THEN it is skipped with a note on stderr, link and target untouched, rows print with exit 0", () => {
  const s = setup();
  mkdirSync(s.boards, { recursive: true });
  const outside = join(tmp("onrails-out-"), "elsewhere.json");
  writeFileSync(outside, "keep\n");
  const target = join(s.boards, "app.github.json");
  symlinkSync(outside, target);
  const r = run(s, ["rows", ...lists(s)]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /skipped the GitHub snapshot/);
  assert.match(r.stdout, /issues\/4\b/);
  assert.equal(readFileSync(outside, "utf8"), "keep\n", "the link's target is untouched");
  assert.equal(lstatSync(target).isSymbolicLink(), true, "the link is still a link");
});

test("AC-1135-4: WHEN a fetched list is invalid JSON or missing THEN the last snapshot is used and the rows are never cleared", () => {
  const s = setup();
  assert.equal(run(s, ["rows", ...lists(s)]).status, 0);
  const snapshot = join(s.boards, "app.github.json");
  const before = readFileSync(snapshot, "utf8");
  assert.match(before, /issues\/4\b/);
  for (const bad of ["{ not json", "", "null"]) {
    writeFileSync(join(s.cache, "prs.json"), bad);
    const r = run(s, ["render", "--print", ...lists(s)]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /issues\/4\b/, `rows survive ${JSON.stringify(bad)}`);
    assert.match(r.stdout, /pull\/5\b/, "the PR rows survive too");
    assert.equal(readFileSync(snapshot, "utf8"), before, "the snapshot is not overwritten");
  }
  const missing = run(s, ["render", "--print", "--github", join(s.cache, "issues.json"), "--github", join(s.cache, "gone.json")]);
  assert.match(missing.stdout, /pull\/5\b/);
});

test("AC-1135-4: WHEN a cache file is linked to a tracked file THEN a render that writes never writes through the link", () => {
  const s = setup();
  mkdirSync(s.boards, { recursive: true });
  const victim = join(s.checkout, "tracked.json");
  writeFileSync(victim, "keep\n");
  symlinkSync(victim, join(s.boards, "app.md"));
  const r = run(s, ["render", ...lists(s)]);
  assert.equal(r.status, 2, r.stderr);
  assert.equal(readFileSync(victim, "utf8"), "keep\n");
});

test("AC-1135-4: WHEN /back fetches the lists THEN its step uses a fresh mktemp -d folder outside every worktree, one absolute path, and checks both fetches", () => {
  const step = BACK.split("\n").find((l) => l.startsWith("1. **Read the board first.**"));
  assert.ok(step, "back step 1 exists");
  assert.match(step, /mktemp -d/);
  assert.match(step, /absolute path/);
  assert.match(step, /outside every worktree/);
  assert.match(step, /gh issue list/);
  assert.match(step, /gh pr list/);
  assert.match(step, /both fetches/);
  assert.match(step, /last snapshot/);
  assert.match(step, /render --print/);
  assert.match(step, /not fed/);
});

// #3211 slice 2 (AC-3144-R6-2): the outcome report counts a journey once, and only on independent proof of the asked revision.
const REV = "a".repeat(40), OLD = "b".repeat(40);
/** Two PRs serving one journey (outcome=checkout) by two builder runs, plus the journey's Uplink feed. */
function replay(s, feed) {
  for (const [pr, thread] of [[5, "build-a"], [6, "build-b"]]) {
    const r = run(s, ["event", "pr-opened", "issue=4", `pr=${pr}`, "outcome=checkout"], { ONRAILS_THREAD: thread });
    assert.equal(r.status, 0, r.stderr);
  }
  mkdirSync(s.boards, { recursive: true });
  writeFileSync(join(s.boards, "app.uplink.jsonl"), feed.map((e) => JSON.stringify({ outcomeId: "checkout", ...e }) + "\n").join(""));
  const r = run(s, ["outcomes", "--revision", REV]);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const DEPLOYED = "2026-12-02T10:00:00.000Z";
const deploy = (sha) => ({ type: "deploy", sha, ts: DEPLOYED });
const accept = (sha, runId, extra = { deployedAt: DEPLOYED }) => ({ type: "acceptance", sha, runId, ts: "2026-12-02T11:00:00.000Z", ...extra });

test("AC-3211-2 (AC-3144-R6-2): WHEN two PRs serve one journey and only one has independent evidence for the requested revision THEN the board outcome report counts one demonstrated journey", () => {
  const s = setup();
  const reviewed = run(s, ["event", "review", "pr=6", "outcome=checkout", "verdict=approve"], { ONRAILS_THREAD: "witness-1" });
  assert.equal(reviewed.status, 0, reviewed.stderr);
  const report = replay(s, [deploy(REV), accept(REV, "witness-1"), accept(OLD, "witness-2")]);
  assert.equal(report.revision, REV);
  assert.equal(report.demonstrated, 1, "two PRs for one journey still count once");
  assert.deepEqual(report.journeys.map((j) => [j.outcomeId, j.prs, j.demonstrated, j.witness]), [["checkout", [5, 6], true, "witness-1"]]);
});

test("AC-3211-2 (AC-3144-R6-2): WHEN the evidence is stale, self-reported or has no witness of the deployed revision THEN the board outcome report shows zero", () => {
  const cases = {
    "a different revision": [deploy(OLD), accept(OLD, "witness-1")],
    "a deploy that moved on": [deploy(REV), accept(REV, "witness-1", { deployedAt: "2026-12-01T10:00:00.000Z" })],
    "the builder's own run": [deploy(REV), accept(REV, "build-a")],
    "a missing witness": [deploy(REV), accept(REV, "witness-1", {}), { type: "use", sha: REV, runId: "user-1", ts: DEPLOYED }],
  };
  for (const [name, feed] of Object.entries(cases)) {
    const report = replay(setup(), feed);
    assert.equal(report.demonstrated, 0, name);
    assert.deepEqual(report.journeys.map((j) => [j.outcomeId, j.prs, j.demonstrated]), [["checkout", [5, 6], false]], name);
    assert.ok(report.journeys[0].missing, `${name}: says what proof is missing`);
  }
});
