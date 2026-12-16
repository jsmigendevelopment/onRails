// #1362: a --repeat results file reads cleanly. toCsvRows keeps every repeat, the last --repeat flag wins, and seconds
// is the runner's own measured time, not the duration Claude Code reports. Fake `claude` only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CSV_HEADER, toCsvRows } from "../lib/report.mjs";
import { RUN, TEST_SCENARIOS, cleanSetup, skipWin } from "./harness.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const RUNS = join(REPO, "research", "agile-flow", "runs");
// The run folders whose frozen to-csv.mjs made a results.csv from raw results files.
const CSV_RUNS = readdirSync(RUNS).filter((name) => readdirSync(join(RUNS, name)).includes("to-csv.mjs"));
const GOOD = { steps: [{ text: "1. Who is it for?\nRecommended: flatmates." }], cost: 0.02 };
const BAD = { steps: [{ write: "app.js", content: "x" }, { text: "Built it." }], cost: 0.03 };
const dry = (...args) => spawnSync(process.execPath, [RUN, "--dry-run", ...args], { encoding: "utf8", env: { ...process.env, PATH: "" } });

const rowsOf = (lines) => {
  const [head, ...rest] = lines.map((l) => l.split(","));
  return rest.map((l) => Object.fromEntries(head.map((h, i) => [h, l[i]])));
};

test("AC-1362-1: WHEN a results file from --repeat 3 is converted to CSV THEN every run of every scenario appears", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { "*": { with: GOOD, without: BAD } });
  const r = run("--scenarios-dir", TEST_SCENARIOS, "--repeat", "3");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const rows = rowsOf(toCsvRows(resultsFile(), { run: "r", machine: "m" }));
  const cases = ["alpha:with", "alpha:without", "beta:with", "beta:without"];
  assert.deepEqual([...new Set(rows.map((row) => row.case))], cases);
  for (const c of cases) {
    const of = (metric) => rows.filter((row) => row.case === c && row.metric === metric);
    assert.deepEqual(of("checks_passed").map((row) => row.iteration), ["1", "2", "3"], c);
    assert.deepEqual(of("checks_passed").map((row) => row.value), c.endsWith(":with") ? ["2", "2", "2"] : ["0", "0", "0"], c);
    assert.deepEqual(of("scenario_pass").map((row) => row.value), c.endsWith(":with") ? ["1", "1", "1"] : [], c);
  }
  assert.equal(rows.length, 2 * 3 * (5 + 4));
});

test("toCsvRows on each committed raw results file gives the committed results.csv, byte for byte", () => {
  assert.ok(CSV_RUNS.length >= 4, CSV_RUNS.join(", "));
  for (const name of CSV_RUNS) {
    // The folder's own RUN and MACHINE, read from its frozen script, which is never run.
    const script = readFileSync(join(RUNS, name, "to-csv.mjs"), "utf8");
    const [run, machine] = ["RUN", "MACHINE"].map((k) => script.match(new RegExp(`^const ${k} = "([^"]+)";$`, "m"))?.[1]);
    assert.ok(run && machine, name);
    // raw/ holds a plain results file; raw-<kit>/ folders prefix each case with <kit>:, in name order.
    const lines = readdirSync(join(RUNS, name)).filter((f) => /^raw(-|$)/.test(f)).sort().flatMap((raw) => {
      const file = readdirSync(join(RUNS, name, raw)).find((f) => f.endsWith(".json"));
      const results = JSON.parse(readFileSync(join(RUNS, name, raw, file), "utf8"));
      return toCsvRows(results, { run, machine, prefix: raw === "raw" ? "" : `${raw.slice(4)}:` }).slice(1);
    });
    const csv = [CSV_HEADER, ...lines].join("\n") + "\n";
    assert.equal(csv, readFileSync(join(RUNS, name, "results.csv"), "utf8"), name);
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
