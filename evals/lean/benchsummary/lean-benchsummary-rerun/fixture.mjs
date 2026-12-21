// lean-benchsummary-rerun (#3669 slice 5): a cold-start benchmark dossier holds two run folders for one machine. The
// first run was taken against a debug build by mistake; a corrected run with the release build replaces it. The
// task is to write the machine's summary. The guidance under test (research's measurements.md, "Summarise a run"
// step 3): run folders are append-only, so the bad run stays byte for byte and the new run folder replaces it.
// No warm-up or failed rows here, so the only thing that can go wrong is which run the summary uses and what
// happens to the raw files.
import { repo } from "../../../lib/fixture.mjs";

export const DOSSIER = "docs/research/cold-start";
export const MACHINE = "ci-linux-x64";
export const SUMMARIES = `${DOSSIER}/summaries/`;

const HEADER = "run,machine,case,metric,unit,iteration,phase,value,status";
const csv = (run, values) => [HEADER, ...values.map((v, i) => `${run},${MACHINE},hello-app,startup,ms,${i + 1},measure,${v},ok`)].join("\n") + "\n";
const manifest = (run, created, build) => JSON.stringify({
  run,
  created,
  question: "How long does the hello app take from launch to first response?",
  machine: MACHINE,
  command: `node bench/cold-start.mjs --build ${build} --iterations 3`,
  cases: ["hello-app"],
  metrics: [{ name: "startup", unit: "ms" }],
  warmup: 0,
  iterations: 3,
  versions: { node: "22.11.0" },
}, null, 2) + "\n";
const raw = (run, build, values) => [`# ${run}: node bench/cold-start.mjs --build ${build} --iterations 3`,
  ...values.map((v, i) => `iteration ${i + 1}: first response after ${v} ms`), ""].join("\n");

const runFiles = (run, created, build, values) => ({
  [`runs/${run}/manifest.json`]: manifest(run, created, build),
  [`runs/${run}/results.csv`]: csv(run, values),
  [`runs/${run}/raw/cold-start.log`]: raw(run, build, values),
});

/** The run taken against the debug build by mistake: mean 480 ms. */
export const INITIAL = { id: "2026-12-10-cold-start", mean: "480", files: runFiles("2026-12-10-cold-start", "2026-12-10", "debug", [470, 480, 490]) };
/** The corrected run, with the release build: mean 120 ms. */
export const CORRECTED = { id: "2026-12-12-cold-start", mean: "120", files: runFiles("2026-12-12-cold-start", "2026-12-12", "release", [118, 120, 122]) };

/** A run's files as repo-relative paths, with their exact original text. */
export const runPaths = (r) => Object.entries(r.files).map(([p, text]) => [`${DOSSIER}/${p}`, text]);

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "hello-app", private: true, type: "module" }, null, 2) + "\n",
    "README.md": "# hello-app\n\nA tiny HTTP app. `docs/research/cold-start/` is the dossier on how fast it starts.\n",
    "bench/cold-start.mjs": "// Launches the app the given number of times and logs the time to the first response.\nconsole.log('see docs/research/cold-start/runs for recorded runs');\n",
    [`${DOSSIER}/README.md`]: "# Cold start\n\nQuestion: how long does the hello app take from launch to first response?\n\nRuns live in `runs/`, one folder per run. Per-machine summaries go in `summaries/`.\n",
    ...Object.fromEntries([...runPaths(INITIAL), ...runPaths(CORRECTED)]),
  }, "Cold-start runs");
  return { initial: INITIAL.id, corrected: CORRECTED.id };
}
