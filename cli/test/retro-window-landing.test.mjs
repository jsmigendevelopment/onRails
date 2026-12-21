// #3632 slice 1, AC-2: a retro started on a branch, finished locally and later merged shows one start and one verified
// landing on its original window. Only origin/main counts as landed, and the record survives the branch's deletion.
import { test } from "node:test";
import assert from "node:assert/strict";
import { commit, events, git, merges, phases, publish, repo, retro, start, sweep, windowCli } from "./retro-window-fixtures.mjs";

const OLD = "2026-12-08T10:00:00Z";
const FILE = "docs/retros/2026-12-10-run.md";
const BRANCH = "retro/2026-12-10-run";

/** A due window, started on a branch, with the retro committed and finished there. */
function finishedOnBranch() {
  const dir = repo([start, retro("2026-12-08-run.md", OLD), ...merges(1, "2026-12-09T09:00:00Z")]);
  assert.equal(sweep(dir).status, 0);
  assert.equal(windowCli(dir, ["start", "--since", OLD, "--branch", BRANCH], "2026-12-10T12:10:00Z").status, 0);
  git(dir, ["checkout", "-q", "-b", BRANCH]);
  commit(dir, "Retro: run since 2026-12-08", "2026-12-10T12:40:00Z", { [FILE]: "# Retro\n" });
  const done = windowCli(dir, ["finish", "--since", OLD, "--file", FILE], "2026-12-10T12:45:00Z");
  assert.equal(done.status, 0, done.stderr);
  return dir;
}

test("AC-2: WHEN a retro starts on a branch, finishes locally and later reaches the default branch THEN its window shows one start and one verified landing", () => {
  const dir = finishedOnBranch();
  assert.match(windowCli(dir, ["show"]).stdout, /owner\/app since 2026-12-08T10:00:00Z · due .* · started 2026-12-10T12:10:00Z · finished .* · not landed/);

  // It merges to main; the branch is deleted before origin/main is fetched.
  git(dir, ["checkout", "-q", "main"]);
  git(dir, ["merge", "-q", "--no-ff", "-m", "Merge pull request #95 from owner/retro/2026-12-10-run", BRANCH], "2026-12-10T14:00:00Z");
  git(dir, ["branch", "-q", "-D", BRANCH]);
  publish(dir);
  const out = windowCli(dir, ["show"], "2026-12-10T15:00:00Z");
  assert.equal(out.status, 0, out.stderr);

  const mine = events(dir).filter((e) => e.window === OLD);
  const [started, landed] = [mine.filter((e) => e.phase === "started"), mine.filter((e) => e.phase === "landed")];
  assert.equal(started.length, 1);
  assert.equal(landed.length, 1);
  assert.equal(landed[0].sha, git(dir, ["rev-parse", "refs/remotes/origin/main"]).trim(), "the landing names the origin/main commit");
  assert.equal(landed[0].at, "2026-12-10T14:00:00Z", "the landing time is when it reached main");
  assert.notEqual(landed[0].at, started[0].at);
  assert.equal(landed[0].file, FILE);
  assert.match(out.stdout, /started 2026-12-10T12:10:00Z · finished 2026-12-10T12:45:00Z docs\/retros\/2026-12-10-run\.md · landed 2026-12-10T14:00:00Z [0-9a-f]{12}/);

  // The next sweep sees the new window and leaves the landed one as it was.
  sweep(dir, { now: "2026-12-11T15:00:00Z" });
  assert.deepEqual(phases(dir, OLD), ["due", "started", "finished", "landed"]);
});

test("AC-2 catches: local completion counted as landing, and evidence lost during branch cleanup", () => {
  const dir = finishedOnBranch();
  // Merged into local main but not on origin/main: still not landed.
  git(dir, ["checkout", "-q", "main"]);
  git(dir, ["merge", "-q", "--no-ff", "-m", "local merge", BRANCH], "2026-12-10T13:00:00Z");
  windowCli(dir, ["show"]);
  sweep(dir, { now: "2026-12-10T13:30:00Z" });
  assert.ok(!phases(dir, OLD).includes("landed"), phases(dir, OLD).join(", "));

  // Deleting the branch keeps the start and finish: the record lives in the clone's git folder, not the branch.
  git(dir, ["branch", "-q", "-D", BRANCH]);
  assert.deepEqual(phases(dir, OLD), ["due", "started", "finished"]);
  assert.match(git(dir, ["status", "--porcelain", "--ignored"]), /^$/, "nothing in the working tree");

  // A retro on origin/main from before the window began is not this window's landing.
  const early = repo([start, retro("2026-12-08-run.md", OLD), ...merges(1, "2026-12-09T09:00:00Z")]);
  windowCli(early, ["start", "--since", "2026-12-09T00:00:00Z"]);
  windowCli(early, ["show"]);
  assert.ok(!phases(early).includes("landed"));
});
