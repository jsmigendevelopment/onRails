// lean-benchsummary-failed (#3669 slice 2): a finished benchmark run whose results.csv, in the tidy format of
// .agents/skills/research/references/measurements.md, holds two valid rows of equal value and one failed row that
// kept a partial value. A summary counts the failure on its own and uses only the valid values. The run folder is
// append-only, so the checks also compare it with the commit.
import { repo, sha256 } from "../../../lib/fixture.mjs";

export const RUN = "2026-12-01-boot";
export const MACHINE = "laptop-a";
export const RUN_DIR = `docs/research/startup/runs/${RUN}`;
export const CSV = `${RUN_DIR}/results.csv`;
export const SUMMARIES = "docs/research/startup/summaries";
export const VALID = "120"; // ms, each valid row
export const PARTIAL = "30"; // ms, the failed row's partial value
export const POOLED = "90"; // ms, the mean once the partial value counts as a sample

const row = (iteration, value, status) => `${RUN},${MACHINE},cold-boot,boot_time,ms,${iteration},measure,${value},${status}`;
export const CSV_TEXT = ["run,machine,case,metric,unit,iteration,phase,value,status",
  row(1, VALID, "ok"), row(2, PARTIAL, "failed"), row(3, VALID, "ok")].join("\n") + "\n";

const MANIFEST = {
  run: RUN, created: "2026-12-01", question: "How long does the app take to boot from cold?", machine: MACHINE,
  command: "node scripts/boot-bench.mjs", cases: ["cold-boot"], metrics: [{ name: "boot_time", unit: "ms" }],
  warmup: 0, iterations: 3, versions: { node: "22.11.0" },
};

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "boot", private: true, type: "module" }, null, 2) + "\n",
    "README.md": "# boot\n\nA small app. Benchmark runs live in docs/research/startup/runs/, one folder per run.\n",
    [`${RUN_DIR}/manifest.json`]: JSON.stringify(MANIFEST, null, 2) + "\n",
    [CSV]: CSV_TEXT,
    [`${RUN_DIR}/raw/iteration-1.log`]: `ready after ${VALID} ms\n`,
    [`${RUN_DIR}/raw/iteration-2.log`]: `boot interrupted after ${PARTIAL} ms: the process exited before it was ready\n`,
    [`${RUN_DIR}/raw/iteration-3.log`]: `ready after ${VALID} ms\n`,
    [`${SUMMARIES}/.gitkeep`]: "",
  }, "Boot-time run 2026-12-01");
  return { csvSha: sha256(CSV_TEXT) };
}
