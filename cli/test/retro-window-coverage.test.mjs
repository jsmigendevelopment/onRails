// #3632 slice 1, AC-3: a window's evidence coverage keeps eligible changes and inspected records apart, keeps an incomplete
// source (#3142) as incomplete, and the window record keeps those counts when the retro finishes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./child.mjs";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv } from "./helpers.mjs";
import { events, gather, repo, retro, start, windowCli } from "./retro-window-fixtures.mjs";
import { coverage } from "../../.agents/skills/retro/scripts/retro-gather.mjs";

const WRITER = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/insights.mjs", import.meta.url));
const SHA = "a".repeat(40);
const OLD = "2026-12-08T10:00:00Z";
const pr = (number) => ({ number, user: { login: "owner" }, editor: null, lastEditedAt: null, title: `Change ${number}`,
  createdAt: "2026-12-09T08:00:00Z", mergedAt: `2026-12-09T${String(10 + number).padStart(2, "0")}:00:00Z`, closedAt: null, additions: 5, deletions: 1 });

/** A window with ten merged pull requests, six of them with a review record; issues were read in part only. */
function window() {
  const dir = repo([start, retro("2026-12-08-run.md", OLD)]);
  for (let n = 1; n <= 6; n++) {
    execFileSync(process.execPath, [WRITER, "write", "review", `pr=${n}`, `sha=${SHA}`, "round=1", "verdict=pass", "must=0", "nice=0"],
      { cwd: dir, encoding: "utf8", env: safeEnv({ ONRAILS_NOW: "2026-12-09T20:00:00.000Z", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }) });
  }
  writeFileSync(join(dir, "..", "prs.json"), JSON.stringify(Array.from({ length: 10 }, (_, i) => pr(i + 1))));
  writeFileSync(join(dir, "..", "issues.json"), "[]");
  return dir;
}

test("AC-3: WHEN a window has ten eligible changes, six inspected records and an incomplete source THEN the counts stay and coverage is incomplete", () => {
  const dir = window();
  const args = ["--scope", "run", "--since", OLD, "--prs", join(dir, "..", "prs.json"), "--issues", join(dir, "..", "issues.json"), "--incomplete", "issues"];
  const json = gather(dir, [...args, "--json"]);
  assert.equal(json.status, 0, json.stderr);
  const data = JSON.parse(json.stdout);
  assert.deepEqual(data.coverage, { eligible: 10, inspected: 6, status: "incomplete", incomplete: ["issues"], unread: [] });
  assert.match(gather(dir, args).stdout, /^coverage: 6 of 10 eligible changes inspected · incomplete \(issues source incomplete\) \[prs file, docs\/insights\]$/m);

  // The finished window keeps the same counts and the incomplete mark.
  writeFileSync(join(dir, "..", "gather.json"), json.stdout);
  const done = windowCli(dir, ["finish", "--since", OLD, "--file", "docs/retros/2026-12-10-run.md", "--coverage", join(dir, "..", "gather.json")]);
  assert.equal(done.status, 0, done.stderr);
  const finished = events(dir).find((e) => e.phase === "finished");
  assert.deepEqual([finished.eligible, finished.inspected, finished.coverage, finished.incomplete], [10, 6, "incomplete", ["issues"]]);
  assert.match(windowCli(dir, ["show"]).stdout, /coverage incomplete: 6 of 10 eligible inspected, incomplete source issues/);
});

test("AC-3 catches: partial input presented as full coverage", () => {
  const read = { prs: true, issues: true };
  const ten = Array.from({ length: 10 }, (_, i) => ({ number: i + 1 }));
  assert.equal(coverage(ten, 0, read).status, "full", "every change inspected and every list whole");
  assert.equal(coverage(ten, 4, read).status, "partial", "four changes with no record");
  assert.equal(coverage(ten, 0, read, ["prs"]).status, "incomplete", "an incomplete list is never full, whatever the counts say");
  assert.equal(coverage(ten, 0, { prs: true, issues: false }).status, "incomplete", "a list not read is not full either");
  assert.deepEqual(coverage([], 0, { prs: false, issues: true }).unread, ["prs"]);
  // A forged coverage that claims more inspected than eligible is no event.
  const dir = window();
  writeFileSync(join(dir, "..", "bad.json"), JSON.stringify({ coverage: { eligible: 6, inspected: 10, status: "full", incomplete: [] } }));
  const bad = windowCli(dir, ["finish", "--since", OLD, "--file", "docs/retros/2026-12-10-run.md", "--coverage", join(dir, "..", "bad.json")]);
  assert.equal(bad.status, 2);
  assert.deepEqual(events(dir), []);
});
