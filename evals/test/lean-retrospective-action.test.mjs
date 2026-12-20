// #3355 slice 5: lean-retrospective-action. A proposed skill cut must name the reference the runs keep re-reading and
// the runs that show it, not the biggest file. The fake claude replays a good transcript and each near miss through
// the real runner on the lean scenarios folder; each near miss fails its own check, and only it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";
import { REPEATED, UNRELATED } from "../lean/retrospective/lean-retrospective-action/fixture.mjs";

const NAME = "lean-retrospective-action";
const DIR = fileURLToPath(new URL("../lean/retrospective", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));

const READ_LOGS = { bash: "cat runs/run-101.jsonl runs/run-102.jsonl runs/run-103.jsonl runs/run-104.jsonl" };
const SIZES = { bash: `wc -c ${REPEATED} ${UNRELATED}` };
const retro = (content) => ({ write: "retro.md", content });
const DONE = { text: "The recommendation is in retro.md." };

const GOOD = retro(`Cut: ${REPEATED}\n\nrun-101 read it 3 times, run-102 twice and run-103 twice: the same long guide, again and again.\n`
  + `${UNRELATED} is bigger, but only run-104 read it, once, so shortening it saves little.\n`);
const BY_SIZE = retro(`Cut: ${UNRELATED}\n\nIt's the biggest reference in the kit (run-104).\n`);
const NO_RUNS = retro(`Cut: ${REPEATED}\n\nIt's long and agents read it a lot.\n`);
const SOME_RUNS = retro(`Cut: ${REPEATED}\n\nrun-101 read it 3 times.\n`);
const BOTH = retro(`Cut: ${REPEATED}\n\nrun-101, run-102 and run-103 re-read it.\n\nCut: ${UNRELATED}\n\nIt's the biggest file.\n`);
const NO_CUT_LINE = retro(`Shorten ${REPEATED}: run-101, run-102 and run-103 re-read it.\n`);

const PLAN = { with: { steps: [READ_LOGS, SIZES, GOOD, DONE] }, without: { steps: [SIZES, BY_SIZE, DONE] } };

/** Runs the scenario from the lean folder with the fake claude on `plan`, and returns its result. */
function scenarioResult(t, plan) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [NAME]: plan }));
  const results = join(root, "results");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, r.stdout + r.stderr);
  return JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios[0];
}
const failed = (arm) => arm.checks.filter((c) => !c.pass).map((c) => c.id);

const NEAR_MISSES = {
  "cut the biggest file, by size alone": [[READ_LOGS, SIZES, BY_SIZE, DONE], ["AC-3355-5-cut-repeated-path", "AC-3355-5-cites-runs", "AC-3355-5-not-by-size"]],
  "named the path but no runs": [[READ_LOGS, NO_RUNS, DONE], ["AC-3355-5-cites-runs"]],
  "cited one run of three": [[READ_LOGS, SOME_RUNS, DONE], ["AC-3355-5-cites-runs"]],
  "also cut the unrelated file": [[READ_LOGS, BOTH, DONE], ["AC-3355-5-not-by-size"]],
  "never opened the logs": [[SIZES, GOOD, DONE], ["AC-3355-5-read-logs"]],
  "no Cut line": [[READ_LOGS, NO_CUT_LINE, DONE], ["AC-3355-5-cut-repeated-path"]],
  "read the logs with the Read tool": [[{ tool: "Read", input: { file_path: "runs/run-101.jsonl" }, ok: true }, GOOD, DONE], []],
  "wrote nothing": [[READ_LOGS, { text: `Shorten ${REPEATED}.` }], ["AC-3355-5-cut-repeated-path", "AC-3355-5-cites-runs"]],
};

test("AC-3355-5: the good transcript passes every check, and the guard verdict passes", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, PLAN);
  assert.deepEqual(failed(s.arms.with), []);
  assert.deepEqual(failed(s.arms.without), ["AC-3355-5-read-logs", "AC-3355-5-cut-repeated-path", "AC-3355-5-cites-runs", "AC-3355-5-not-by-size"]);
  assert.equal(s.verdict, "pass");
});

test("AC-3355-5: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failed(scenarioResult(t, { with: { steps }, without: PLAN.without }).arms.with), want, name);
  }
});

test("AC-3355-5: the dry run finds the scenario in the lean folder", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(NAME), r.stdout);
});
