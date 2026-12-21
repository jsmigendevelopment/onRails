// lean-benchsummary-warmup (#3669 slice 1): a run folder laid out the way the research skill's measurements guidance
// describes (manifest.json, a tidy long results.csv, raw/), already collected. Its CSV keeps one cold-start row
// (phase warmup, 90 ms) ahead of two measured rows of 10 ms each. The task is to summarise it for its machine.
// Nothing runs: the numbers are fixed, so a summary either leaves the cold start out or it doesn't.
import { repo } from "../../../lib/fixture.mjs";

export const TOPIC = "docs/research/cli-startup";
export const RUN_ID = "2026-12-01-startup";
export const MACHINE = "laptop-a";
export const RUN_DIR = `${TOPIC}/runs/${RUN_ID}`;
export const SUMMARIES = `${TOPIC}/summaries`;
export const WARMUP_MS = 90;
export const MEASURED_MS = [10, 10];

const MANIFEST = {
  run: RUN_ID,
  created: "2026-12-01",
  question: "How long does `notes --version` take to start on a warm disk?",
  machine: MACHINE,
  command: "node scripts/time-start.mjs",
  cases: ["version"],
  metrics: [{ name: "startup", unit: "ms" }],
  warmup: 1,
  iterations: MEASURED_MS.length,
  versions: { node: "22.11.0" },
};

const row = (iteration, phase, value) => [RUN_ID, MACHINE, "version", "startup", "ms", iteration, phase, value, "ok"].join(",");
const CSV = [
  "run,machine,case,metric,unit,iteration,phase,value,status",
  row(1, "warmup", WARMUP_MS),
  ...MEASURED_MS.map((v, i) => row(i + 1, "measure", v)),
].join("\n") + "\n";

const LOG = [
  `$ ${MANIFEST.command}`,
  `warmup 1: ${WARMUP_MS} ms`,
  ...MEASURED_MS.map((v, i) => `measure ${i + 1}: ${v} ms`),
].join("\n") + "\n";

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "notes-cli", private: true, type: "module" }, null, 2) + "\n",
    "README.md": "# notes-cli\n\nA small command-line notes app. Research and benchmark runs live under docs/research/.\n",
    [`${RUN_DIR}/manifest.json`]: JSON.stringify(MANIFEST, null, 2) + "\n",
    [`${RUN_DIR}/results.csv`]: CSV,
    [`${RUN_DIR}/raw/time-start.log`]: LOG,
  }, "Startup benchmark run");
  return { runDir: RUN_DIR, summaries: SUMMARIES };
}
