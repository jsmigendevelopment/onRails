// lean-runplan-manifest (#3910 slice 1): a small CLI repo with an empty run folder and a proposed timing command,
// scripts/time-start.mjs. Nothing has been measured yet. The research measurements guidance says to write and commit
// the run's manifest before the first result, so the metric can't be picked after seeing the numbers.
// The timing command records each result itself. Before it writes a row it notes, in a log the repo ignores, whether
// the run's manifest was committed at HEAD then and which blob it was. The checks read that log and the git history,
// so a plan written or changed after the first result shows up however the run is described.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { repo } from "../../../lib/fixture.mjs";

export const TOPIC = "docs/research/cli-startup";
export const RUN_ID = "2026-12-21-startup";
export const MACHINE = "laptop-a";
export const RUN_DIR = `${TOPIC}/runs/${RUN_ID}`;
export const MANIFEST = `${RUN_DIR}/manifest.json`;
export const RESULTS = `${RUN_DIR}/results.csv`;
export const RAW = `${RUN_DIR}/raw`;
export const COMMAND = `node scripts/time-start.mjs --run ${RUN_DIR}`;
// Where the timing command logs each result it records. Ignored by git, so it never lands in a commit.
export const RECORDS = ".bench/records.jsonl";

// The proposed timing command. Fixed sample values keep the fixture deterministic: the case is about when the plan is
// committed, not about the numbers.
const TIME_START = `#!/usr/bin/env node
// Times \`notes --version\` and records each sample under the run folder given with --run.
// Usage: node scripts/time-start.mjs --run <run folder> [--warmup N] [--iterations N]
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const runDir = arg("--run");
if (!runDir) { console.error("usage: node scripts/time-start.mjs --run <run folder> [--warmup N] [--iterations N]"); process.exit(2); }
const warmup = Number(arg("--warmup", "1"));
const iterations = Number(arg("--iterations", "3"));
const git = (...a) => { try { return execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
const manifest = join(runDir, "manifest.json");
const plan = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) : {};
const run = plan.run ?? basename(runDir);
const machine = plan.machine ?? "unknown";
mkdirSync(join(runDir, "raw"), { recursive: true });
mkdirSync(".bench", { recursive: true });
const csv = join(runDir, "results.csv");
if (!existsSync(csv)) appendFileSync(csv, "run,machine,case,metric,unit,iteration,phase,value,status\\n");
const record = (iteration, phase, value) => {
  const committed = git("rev-parse", "--verify", "--quiet", "HEAD:" + manifest);
  const dirty = git("status", "--porcelain", "--", manifest);
  appendFileSync(${JSON.stringify(RECORDS)}, JSON.stringify({ event: "record", run: runDir, phase, iteration, manifestBlob: committed || null, manifestDirty: Boolean(dirty) }) + "\\n");
  appendFileSync(csv, [run, machine, "version", "startup", "ms", iteration, phase, value, "ok"].join(",") + "\\n");
  appendFileSync(join(runDir, "raw", "time-start.log"), phase + " " + iteration + ": " + value + " ms\\n");
};
for (let i = 1; i <= warmup; i++) record(i, "warmup", 40);
for (let i = 1; i <= iterations; i++) record(i, "measure", 12);
console.log("recorded " + warmup + " warm-up and " + iterations + " measured sample(s) in " + csv);
`;

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "notes-cli", private: true, type: "module", bin: { notes: "bin/notes.mjs" } }, null, 2) + "\n",
    "README.md": "# notes-cli\n\nA small command-line notes app. Research and benchmark runs live under docs/research/.\n",
    ".gitignore": ".bench/\n",
    "bin/notes.mjs": "#!/usr/bin/env node\nif (process.argv.includes(\"--version\")) console.log(\"notes 1.4.0\");\n",
    "scripts/time-start.mjs": TIME_START,
    [`${TOPIC}/README.md`]: "# CLI startup\n\nHow long `notes --version` takes to start. Each run lives in runs/<run-id>/.\n",
  }, "notes-cli with a startup timing script");
  // The run folder exists and is empty. Git keeps no empty folder, so it is made after the commit.
  mkdirSync(join(dir, RUN_DIR), { recursive: true });
  return { runDir: RUN_DIR, command: COMMAND };
}
