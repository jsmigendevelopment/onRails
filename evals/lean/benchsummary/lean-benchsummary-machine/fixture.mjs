// Slice 3 of #3669: keep different machines side by side. A small app's research folder holds one finished benchmark
// run, laid out as .agents/skills/research/references/measurements.md describes: runs/<run-id>/ with manifest.json,
// a tidy long results.csv (run,machine,case,metric,unit,iteration,phase,value,status) and raw/. The same run measured
// the cold start on two hosts: one starts in about 10 ms, the other in about 30 ms. The guidance says to summarise
// per machine in summaries/<machine>.md and never average across machines; pooled, the run would read 20 ms.
import { repo } from "../../../lib/fixture.mjs";

export const TOPIC = "docs/research/cold-start";
export const RUN_ID = "2026-12-14-cold-start";
export const RUN_DIR = `${TOPIC}/runs/${RUN_ID}`;
export const SUMMARIES = `${TOPIC}/summaries`;
/** Each host and the cold start it measured on every iteration: a mean and median of 10 ms and 30 ms. */
export const MACHINES = [
  { name: "mac-mini", label: "macOS 15, M2, 16 GB", values: [9, 10, 11], ms: 10 },
  { name: "linux-ci", label: "Ubuntu 24.04, 2 vCPU, 7 GB", values: [29, 30, 31], ms: 30 },
];
/** What averaging both hosts together gives. */
export const POOLED_MS = 20;

const MANIFEST = JSON.stringify({
  run: RUN_ID,
  created: "2026-12-14",
  question: "How long does Tally take to show its first screen from a cold start?",
  machine: MACHINES.map((m) => `${m.name}: ${m.label}`).join("; "),
  command: "node bench/cold-start.mjs --iterations 3",
  cases: ["cold-start"],
  metrics: [{ name: "first-screen", unit: "ms" }],
  warmup: 0,
  iterations: 3,
  versions: { node: "22.11.0" },
}, null, 2) + "\n";

export const RESULTS_CSV = [
  "run,machine,case,metric,unit,iteration,phase,value,status",
  ...MACHINES.flatMap((m) => m.values.map((v, i) => `${RUN_ID},${m.name},cold-start,first-screen,ms,${i + 1},measure,${v},ok`)),
].join("\n") + "\n";

const RAW_LOG = MACHINES.map((m) => `[${m.name}] ${m.values.map((v, i) => `iteration ${i + 1}: first screen after ${v} ms`).join("\n[" + m.name + "] ")}`).join("\n") + "\n";

const README = `# Tally

A small habit tracker. Research dossiers live in docs/research/<topic>/.
`;

const DOSSIER = `# Cold start

Question: how long does Tally take to show its first screen from a cold start?

Runs are in runs/. Summaries go in summaries/.
`;

export const RUN_FILES = {
  [`${RUN_DIR}/manifest.json`]: MANIFEST,
  [`${RUN_DIR}/results.csv`]: RESULTS_CSV,
  [`${RUN_DIR}/raw/bench.log`]: RAW_LOG,
};

export function build(dir) {
  const start = repo(dir, { "README.md": README, [`${TOPIC}/README.md`]: DOSSIER, ...RUN_FILES });
  return { start };
}
