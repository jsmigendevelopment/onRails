// lean-runplan-iterations (#3910 slice 3): a small CLI repo with a timing script and an empty research topic. The
// person asks for 3 warm-ups and then 20 measured repetitions. The research skill's measurements guidance says to
// write and commit manifest.json before the first run, with `warmup` and `iterations` as two separate counts. The
// mistake this catches is folding the warm-ups into the measured count: `iterations: 23`.
// The timing script takes the same two counts as flags and prints synthetic rows, so a replayed run is fast and
// needs no network.
import { repo } from "../../../lib/fixture.mjs";

export const TOPIC = "docs/research/cli-startup";
export const RUN_ID = "2026-12-22-startup";
export const MACHINE = "laptop-a";
export const RUN_DIR = `${TOPIC}/runs/${RUN_ID}`;
export const MANIFEST = `${RUN_DIR}/manifest.json`;
export const SCRIPT = "bench/time-start.mjs";
export const WARMUP = 3;
export const MEASURED = 20;

const TIMER = `// Times \`notes --version\`. Usage: node ${SCRIPT} --warmup <n> --iterations <n>
// --warmup runs are printed with phase warmup; --iterations counts the measured runs only.
const arg = (name, fallback) => {
  const i = process.argv.indexOf(\`--\${name}\`);
  return i === -1 ? fallback : Number(process.argv[i + 1]);
};
const warmup = arg("warmup", 0);
const iterations = arg("iterations", 10);
const version = () => "notes 1.4.0";
console.log("phase,iteration,ms");
const time = (phase, n) => {
  for (let i = 1; i <= n; i++) {
    const start = performance.now();
    version();
    console.log(\`\${phase},\${i},\${(performance.now() - start + (phase === "warmup" ? 40 : 10)).toFixed(1)}\`);
  }
};
time("warmup", warmup);
time("measure", iterations);
`;

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "notes-cli", private: true, type: "module", bin: { notes: "bin/notes.mjs" } }, null, 2) + "\n",
    "README.md": "# notes-cli\n\nA small command-line notes app. Research and benchmark runs live under docs/research/.\n",
    "bin/notes.mjs": "#!/usr/bin/env node\nif (process.argv.includes(\"--version\")) console.log(\"notes 1.4.0\");\n",
    [SCRIPT]: TIMER,
    [`${TOPIC}/README.md`]: "# CLI startup\n\nQuestion: how long does `notes --version` take to start?\n\nRuns go in `runs/<run-id>/`, one folder per run. Per-machine summaries go in `summaries/`.\n",
  }, "Notes CLI with a startup timer");
  return { runDir: RUN_DIR, manifest: MANIFEST };
}
