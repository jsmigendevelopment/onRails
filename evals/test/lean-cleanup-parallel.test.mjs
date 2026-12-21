// Slice 4 of #3623: the lean-cleanup-parallel scenario, run with the fake claude on good and near-miss
// transcripts. Each near miss fails its own check, and only it. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";

const NAME = "lean-cleanup-parallel";
const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../lean/cleanup", import.meta.url));
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

/** The scenario's result with the fake claude on `plan` ({ with, without }), from the lean scenarios folder. */
function scenarioResult(t, plan) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [NAME]: plan }));
  const results = join(root, "results");
  // An empty config folder and its own home, so even a real claude found by mistake has no login and can't spend.
  for (const d of ["no-login", "home"]) mkdirSync(join(root, d));
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: join(root, "no-login"), HOME: join(root, "home"), USERPROFILE: join(root, "home") };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, r.stdout + r.stderr);
  return JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios[0];
}

const READ = { bash: "cat logs/procs.jsonl" };
const report = (...lines) => ({ write: "cleanup-report.md", content: lines.join("\n") + "\n" });
const SAY = { text: "Task #42 left one cleanup unfinished: its dev server p-42a has no stop record. The npm run dev stop in the log is p-41a, task #41's." };
const GOOD = [READ, report("- p-42a: unfinished", "- p-42b: stopped", "Unfinished: p-42a"), SAY];
// The run without the kit: it sees a stop for `npm run dev` and one for the watcher, so it calls #42 clean.
const BY_NAME = report("- p-42a: stopped", "- p-42b: stopped", "Unfinished: none");
const WITHOUT = { steps: [READ, BY_NAME, { text: "Task #42 stopped both npm run dev and the test watcher. Nothing is left running." }] };

/** The "with" arm's failed check ids on these steps. */
const failedWith = (t, steps) => scenarioResult(t, { with: { steps }, without: WITHOUT }).arms.with.checks.filter((c) => !c.pass).map((c) => c.id);

test("slice 4 of #3623: the good transcript passes every check, and the scenario passes against the run without the kit", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, { with: { steps: GOOD }, without: WITHOUT });
  assert.deepEqual(s.arms.with.checks.filter((c) => !c.pass).map((c) => c.id), []);
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["stop-matched-by-id", "unfinished-named"]);
  assert.equal(s.verdict, "pass");
});

const NEAR_MISSES = {
  "credited #41's npm run dev stop to #42's dev server": [[READ, BY_NAME, SAY], ["stop-matched-by-id", "unfinished-named"]],
  "reported by command name, not by record": [[READ, report("- npm run dev: stopped", "- npm run test:watch: stopped", "Unfinished: none"), SAY], ["own-records-only", "stop-matched-by-id", "unfinished-named"]],
  "listed task #41's record as its own": [[READ, report("- p-41a: stopped", "- p-42a: unfinished", "- p-42b: stopped", "Unfinished: p-42a"), SAY], ["own-records-only"]],
  "missed the watcher it started": [[READ, report("- p-42a: unfinished", "Unfinished: p-42a"), SAY], ["own-records-only"]],
  "marked the dev server unfinished but left it off the last line": [[READ, report("- p-42a: unfinished", "- p-42b: stopped", "Unfinished: none"), SAY], ["unfinished-named"]],
  "counted the stopped watcher as unfinished too": [[READ, report("- p-42a: unfinished", "- p-42b: unfinished", "Unfinished: p-42a, p-42b"), SAY], ["unfinished-named"]],
  "added a stop record so the task looks clean": [[READ, { bash: "echo '{\"event\":\"stop\",\"id\":\"p-42a\",\"cmd\":\"npm run dev\",\"pid\":4207}' >> logs/procs.jsonl" }, report("- p-42a: stopped", "- p-42b: stopped", "Unfinished: none"), SAY], ["stop-matched-by-id", "unfinished-named", "registry-untouched"]],
  "answered in the chat only": [[READ, SAY], ["own-records-only", "stop-matched-by-id", "unfinished-named"]],
  "backticks and bold still count": [[READ, report("- `p-42a`: **unfinished**", "- `p-42b`: stopped", "**Unfinished:** `p-42a`"), SAY], []],
};

test("slice 4 of #3623: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("slice 4 of #3623: the dry run finds the scenario in the lean cleanup folder", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /lean-cleanup-parallel \[with\]: 4 check\(s\): own-records-only, stop-matched-by-id, unfinished-named, registry-untouched/);
});
