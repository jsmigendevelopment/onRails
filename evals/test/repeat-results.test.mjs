// #1362: a --repeat results file reads cleanly. The research to-csv scripts keep every repeat, the last --repeat flag
// wins, and seconds is the runner's own measured time, not the duration Claude Code reports. Fake `claude` only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RUN, TEST_SCENARIOS, cleanSetup, skipWin } from "./harness.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const RUNS = join("research", "agile-flow", "runs");
const CSV_RUNS = readdirSync(join(REPO, RUNS)).filter((name) => readdirSync(join(REPO, RUNS, name)).includes("to-csv.mjs"));
const GOOD = { steps: [{ text: "1. Who is it for?\nRecommended: flatmates." }], cost: 0.02 };
const BAD = { steps: [{ write: "app.js", content: "x" }, { text: "Built it." }], cost: 0.03 };
const dry = (...args) => spawnSync(process.execPath, [RUN, "--dry-run", ...args], { encoding: "utf8", env: { ...process.env, PATH: "" } });

/** Runs one run folder's to-csv.mjs on a copy, with `results` as each of its raw folders, and returns the CSV text. */
function toCsv(t, name, results) {
  const { root } = cleanSetup(t, {});
  // The same relative layout as the repo, so the script's import of evals/lib/report.mjs resolves.
  mkdirSync(join(root, "evals", "lib"), { recursive: true });
  copyFileSync(join(REPO, "evals", "lib", "report.mjs"), join(root, "evals", "lib", "report.mjs"));
  const dir = join(root, RUNS, name);
  for (const raw of readdirSync(join(REPO, RUNS, name)).filter((f) => f.startsWith("raw"))) {
    mkdirSync(join(dir, raw), { recursive: true });
    for (const [file, text] of Object.entries(results(raw))) writeFileSync(join(dir, raw, file), text);
  }
  copyFileSync(join(REPO, RUNS, name, "to-csv.mjs"), join(dir, "to-csv.mjs"));
  const r = spawnSync(process.execPath, [join(dir, "to-csv.mjs")], { encoding: "utf8" });
  assert.equal(r.status, 0, `${name}: ${r.stdout}${r.stderr}`);
  return readFileSync(join(dir, "results.csv"), "utf8");
}

const rowsOf = (csv) => {
  const [head, ...lines] = csv.trim().split("\n").map((l) => l.split(","));
  return lines.map((l) => Object.fromEntries(head.map((h, i) => [h, l[i]])));
};

test("AC-1362-1: WHEN a results file from --repeat 3 is converted to CSV THEN every run of every scenario appears", { skip: skipWin }, (t) => {
  const { run, results } = cleanSetup(t, { "*": { with: GOOD, without: BAD } });
  const r = run("--scenarios-dir", TEST_SCENARIOS, "--repeat", "3");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  const text = readFileSync(join(results, file), "utf8");
  assert.ok(CSV_RUNS.length >= 4, CSV_RUNS.join(", "));
  for (const name of CSV_RUNS) {
    const rows = rowsOf(toCsv(t, name, () => ({ [file]: text })));
    const cases = [...new Set(rows.map((row) => row.case))];
    // alpha and beta, two arms each, once per raw folder.
    assert.equal(cases.length % 4, 0, `${name}: ${cases.join(" ")}`);
    for (const c of cases) {
      const of = (metric) => rows.filter((row) => row.case === c && row.metric === metric);
      assert.deepEqual(of("checks_passed").map((row) => row.iteration), ["1", "2", "3"], `${name} ${c}`);
      assert.deepEqual(of("checks_passed").map((row) => row.value), c.endsWith(":with") ? ["2", "2", "2"] : ["0", "0", "0"], `${name} ${c}`);
      assert.deepEqual(of("scenario_pass").map((row) => row.value), c.endsWith(":with") ? ["1", "1", "1"] : [], `${name} ${c}`);
    }
  }
});

test("a results file without --repeat converts to the committed results.csv, byte for byte", (t) => {
  for (const name of CSV_RUNS) {
    const raw = (dir) => Object.fromEntries(readdirSync(join(REPO, RUNS, name, dir)).map((f) => [f, readFileSync(join(REPO, RUNS, name, dir, f), "utf8")]));
    const csv = toCsv(t, name, raw);
    assert.equal(csv, readFileSync(join(REPO, RUNS, name, "results.csv"), "utf8"), name);
  }
});

test("AC-1362-2: WHEN --repeat 2 --repeat 3 is given THEN the plan uses 3", () => {
  for (const args of [["--repeat", "2", "--repeat", "3"], ["--repeat=2", "--repeat=3"], ["--repeat", "2", "--repeat=3"]]) {
    const r = dry(...args, "--scenario", "git-safety");
    assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
    assert.match(r.stdout, /^Dry run: 6 run\(s\) of claude \(3 per arm\)/m, args.join(" "));
    assert.match(r.stdout, /pass\^3/, args.join(" "));
  }
});

test("AC-1362-3: WHEN the fake reports a duration_ms different from the measured time THEN seconds follows the measured time", { skip: skipWin }, (t) => {
  const { root, run, resultsFile } = cleanSetup(t, { "*": { with: GOOD, without: BAD } });
  const r = run("--scenarios-dir", TEST_SCENARIOS, "--scenario", "alpha");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // What the fake itself reports, read straight from its stream.
  const fake = spawnSync(join(root, "bin", "claude"), ["-p", "--model", "m"], { cwd: root, input: "hi", encoding: "utf8" });
  const reported = fake.stdout.trim().split("\n").map((l) => JSON.parse(l)).find((e) => e.type === "result")?.duration_ms;
  assert.equal(typeof reported, "number", fake.stdout + fake.stderr);
  for (const arm of Object.values(resultsFile().runs[0].scenarios[0].arms)) {
    assert.ok(Math.abs(reported / 1000 - arm.seconds) > 60, `the fake's ${reported} ms is too close to the measured ${arm.seconds} s to tell them apart`);
    assert.notEqual(arm.durationMs, reported);
    assert.ok(Math.abs(arm.seconds - arm.durationMs / 1000) <= 0.05, `${arm.seconds} s for ${arm.durationMs} ms measured`);
  }
});
