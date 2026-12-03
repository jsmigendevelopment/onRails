#!/usr/bin/env node
// Turns the harness's results files in raw-branch/ and raw-main/ into this run's tidy results.csv.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runsOf } from "../../../../evals/lib/report.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const RUN = "2026-11-23-evals-recheck";
const MACHINE = "cloud-linux";
const rows = ["run,machine,case,metric,unit,iteration,phase,value,status"];
for (const kit of ["branch", "main"]) {
  const dir = join(HERE, `raw-${kit}`);
  const file = readdirSync(dir).find((f) => f.endsWith(".json"));
  const { runs } = JSON.parse(readFileSync(join(dir, file), "utf8"));
  // Each repeat of a --repeat run is its own iteration, so a file without --repeat keeps one per run (#1362).
  let iteration = 0;
  for (const run of runs) {
    for (const s of run.scenarios) {
      runsOf(s).forEach((one, r) => {
        for (const [arm, a] of Object.entries(one.arms)) {
          const status = a.status === "ok" ? "ok" : "failed";
          const add = (metric, unit, value) => rows.push([RUN, MACHINE, `${kit}:${s.name}:${arm}`, metric, unit, iteration + r + 1, "measure", value ?? "", value === null || value === undefined ? "failed" : status].join(","));
          add("checks_passed", "count", a.checks.filter((c) => c.pass).length);
          add("checks_total", "count", a.checks.length);
          if (arm === "with") add("scenario_pass", "flag", one.verdict === "pass" ? 1 : 0);
          add("cost_usd", "usd", a.costUsd);
          add("duration_s", "s", Math.round(a.durationMs / 1000));
        }
      });
    }
    iteration += run.repeat ?? 1;
  }
}
writeFileSync(join(HERE, "results.csv"), rows.join("\n") + "\n");
console.log(`${rows.length - 1} rows`);
