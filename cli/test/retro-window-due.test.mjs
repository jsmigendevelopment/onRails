// #3632 slice 1, AC-1: the sweep logs each window's due or skipped phase against the existing thresholds (over 24 hours,
// or 5 merges), and a retro that is already running is logged as skipped, never as a second start.
import { test } from "node:test";
import assert from "node:assert/strict";
import { events, merges, phases, pr, repo, retro, start, sweep, windowCli } from "./retro-window-fixtures.mjs";

const LAST = "2026-12-10T01:00:00Z"; // the last retro landed 11 hours before NOW
const OLD = "2026-12-08T10:00:00Z"; // over 24 hours before NOW

test("AC-1: WHEN synthetic sweeps cross the age and merge thresholds THEN the window shows due only once a threshold is crossed", () => {
  const four = repo([start, retro("2026-12-09-run.md", "2026-12-09T23:00:00Z"), retro("2026-12-10-run.md", LAST), ...merges(4, "2026-12-10T02:00:00Z")]);
  assert.equal(sweep(four, { now: "2026-12-10T11:00:00Z" }).status, 1, "4 merges and 10 hours: not due");
  assert.deepEqual(events(four), [], "not due yet: the window has no phase");

  // A fifth merge crosses the merge threshold; today's retro is on main, so the sweep skips it and says why.
  const five = repo([start, retro("2026-12-10-run.md", LAST), ...merges(5, "2026-12-10T02:00:00Z")]);
  assert.equal(sweep(five).stdout, "not due (today's retro is on main)\n");
  assert.deepEqual(phases(five, LAST), ["skipped:today's retro is on main"]);

  // Over 24 hours with a merge since: due, under the window that starts at the last retro's landing.
  const aged = repo([start, retro("2026-12-08-run.md", OLD), ...merges(1, "2026-12-09T09:00:00Z")]);
  const out = sweep(aged);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, `due --since ${OLD}\n`);
  assert.deepEqual(events(aged).map(({ project, window, phase }) => ({ project, window, phase })), [{ project: "owner/app", window: OLD, phase: "due" }]);

  // A quiet window over 24 hours is skipped for no merges, not shown as due.
  const quiet = repo([start, retro("2026-12-08-run.md", OLD)]);
  sweep(quiet);
  assert.deepEqual(phases(quiet, OLD), ["skipped:no merges since"]);
});

test("AC-1: WHEN a sweep finds a running retro THEN the window shows it started once and skipped, with no duplicate start", () => {
  const dir = repo([start, retro("2026-12-08-run.md", OLD), ...merges(1, "2026-12-09T09:00:00Z")]);
  assert.equal(sweep(dir).status, 0);
  const running = [{ id: "r1", job: `retro --since ${OLD}`, kind: "agent", launched: "2026-12-10T12:05:00Z" }];
  for (let i = 0; i < 3; i++) {
    const out = sweep(dir, { ledger: running, now: `2026-12-10T1${3 + i}:00:00Z` });
    assert.equal(out.stdout, "not due (a retro is in flight in the ledger)\n");
    assert.equal(out.status, 1);
  }
  assert.deepEqual(phases(dir, OLD), ["due", "started", "skipped:retro in flight"]);
  assert.equal(events(dir).find((e) => e.phase === "started").at, "2026-12-10T12:05:00Z", "the start time is the run's launch");

  // An explicit start for the same window is refused, so no second retro runs for it.
  const again = windowCli(dir, ["start", "--since", OLD, "--branch", "retro/2026-12-10-run"]);
  assert.equal(again.status, 1, again.stderr);
  assert.match(again.stdout, /^already started: window owner\/app since 2026-12-08T10:00:00Z/);
  assert.equal(phases(dir, OLD).filter((p) => p === "started").length, 1);

  // An open retro pull request suppresses the start too, and shows the window finished on its branch.
  const open = repo([start, retro("2026-12-08-run.md", OLD), ...merges(1, "2026-12-09T09:00:00Z")]);
  sweep(open, { prs: [pr(7, `Retro: run since ${OLD}`, "retro/2026-12-10-run")] });
  assert.deepEqual(phases(open, OLD), ["finished", "skipped:retro pull request open"]);
  assert.equal(events(open)[0].branch, "retro/2026-12-10-run");
});

test("AC-1 catches: a changed threshold or a start logged for a suppressed attempt", () => {
  // 23 hours and 4 merges must stay quiet: a lowered threshold would log due here.
  const young = repo([start, retro("2026-12-09-run.md", "2026-12-09T13:00:00Z"), ...merges(4, "2026-12-09T14:00:00Z")]);
  assert.equal(sweep(young).status, 1);
  assert.deepEqual(events(young), []);
  // A suppressed sweep with no run in the ledger logs no start.
  const dir = repo([start, retro("2026-12-10-run.md", LAST), ...merges(5, "2026-12-10T02:00:00Z")]);
  sweep(dir);
  assert.ok(!phases(dir).includes("started"), phases(dir).join(", "));
});
