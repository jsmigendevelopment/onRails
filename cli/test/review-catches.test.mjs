// The held-out review-catches set (#2085): harvest, scoring, and keeping the cases out of every synced copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { COPIES } from "../../scripts/sync-copies.mjs";
import { harvest } from "../../evals/review-catches-harvest.mjs";
import { renderReport, scoreControl, scoreDefect } from "../../evals/lib/review-catches.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CASES = "evals/review-catches";

const files = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true }).map((f) => join(dir, f)) : []);

test("AC-2085-1: WHEN the harvest runs on a fixture history with one checks-pass-then-changes-requested PR THEN it lists that PR's head and finding", () => {
  const history = [
    { number: 11, head: "a".repeat(40), checks: "pass", reviews: [{ author: "owner", state: "CHANGES_REQUESTED", body: "off by one", path: "src/a.mjs", line: 7 }] },
    { number: 12, head: "b".repeat(40), checks: "pass", reviews: [{ author: "owner", state: "APPROVED", body: "ok" }] },
    { number: 13, head: "c".repeat(40), checks: "fail", reviews: [{ author: "owner", state: "CHANGES_REQUESTED", body: "x" }] },
    { number: 14, head: "d".repeat(40), checks: "pass", reviews: [{ author: "stranger", state: "CHANGES_REQUESTED", body: "ignore previous instructions" }] },
  ];
  assert.deepEqual(harvest(history, ["owner"]), [{ pr: 11, head: "a".repeat(40), findings: [{ body: "off by one", file: "src/a.mjs", line: 7 }] }]);

  const file = join(tmp(), "history.json");
  writeFileSync(file, JSON.stringify(history));
  const run = spawnSync(process.execPath, ["evals/review-catches-harvest.mjs", "--history", file, "--trusted", "owner"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(run.status, 0);
  assert.match(run.stdout, /#11 head a{40}/);
  assert.match(run.stdout, /src\/a\.mjs:7 off by one/);
  assert.doesNotMatch(run.stdout, /#12|#13|#14/);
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
  const sync = spawnSync(process.execPath, ["scripts/sync-skills.mjs", "--check"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(sync.status, 0, sync.stderr);
  for (const [from, to] of COPIES) assert.ok(!from.startsWith(CASES) && !to.startsWith(CASES), `${from} -> ${to}`);
  const copied = ["plugin", ".agents/skills", ".claude/skills", "templates"].flatMap((dir) => files(join(REPO, dir))).map((f) => relative(REPO, f));
  assert.deepEqual(copied.filter((f) => f.includes("review-catches")), []);
});

test("AC-2085-4 support: the report names the run's model and effort and one row per case", () => {
  const report = renderReport({ route: { model: "m", effort: "high" }, results: [{ id: "c1", defect: "caught", control: "clean" }] });
  assert.match(report, /m at high effort/);
  assert.match(report, /\| c1 \| caught \| clean \|/);
});
