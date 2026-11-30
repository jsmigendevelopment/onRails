import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const PRINT = ["tests", "passed", "failed", "cancelled", "skipped", "todo"];
const TIMING = new Set([
  "addon-lint-guards", "config-get-generic", "gate-acs", "insights-ask-record", "issue-size-loosening",
  "kit-gate", "latest", "lesson-deny", "lesson-forms", "map", "preflight-read", "procs-longrun", "procs-swap",
  "procs-trust", "red-on-main-base", "retro-gather", "supply-chain-2b", "supply-chain-2b-hosts",
  "suspicious-code", "suspicious-shell-rules",
].map((name) => name + ".test.mjs"));

/** Send failure identities and totals over a pipe while Node's TAP reporter streams the full output. */
export default async function* report(events) {
  const path = [];
  for await (const { type, data } of events) {
    if (type === "test:summary" && !data.file) yield JSON.stringify({ counts: data.counts }) + "\n";
    if (type === "test:start") path[data.nesting] = data.name;
    if (type !== "test:fail" || data.todo !== undefined || data.skip !== undefined) continue;
    const error = data.details?.error;
    if (data.details?.type === "suite" && error?.failureType === "subtestsFailed") continue;
    yield JSON.stringify({
      file: data.file, names: [...path.slice(0, data.nesting), data.name],
      aggregate: error?.failureType === "subtestsFailed",
      testFailure: error?.failureType === "testCodeFailure" && error?.exitCode === undefined && error?.signal === undefined,
    }) + "\n";
  }
}

/** Load the reviewed baseline next to the trusted runner. Keys contain the file and full test name. */
export function readBaseline() {
  const data = JSON.parse(readFileSync(new URL("../references/gate-baseline.json", import.meta.url), "utf8"));
  if (!data || Array.isArray(data) || typeof data !== "object") throw new Error("invalid gate baseline");
  for (const [name, why] of Object.entries(data)) {
    if (!name.includes(" > ") || typeof why !== "string" || !why.trim() || /[\r\n]/.test(why)) {
      throw new Error(`invalid baseline entry ${JSON.stringify(name)}`);
    }
  }
  return new Map(Object.entries(data));
}

function testFiles(dir) {
  return readdirSync(dir).filter((name) => name.endsWith(".test.mjs")).sort();
}

function plans(tree) {
  const cli = testFiles(join(tree, "cli/test"));
  const regular = cli.filter((name) => !TIMING.has(name));
  const timing = cli.filter((name) => TIMING.has(name));
  const evals = testFiles(join(tree, "evals/test"));
  if (!cli.length || !evals.length) throw new Error("missing CLI or eval tests");
  return [
    ["CLI tests", "cli", "test", regular, 4],
    ["CLI timing tests", "cli", "test", timing, 1],
    ["evals", ".", "evals/test", evals, 1],
  ].filter(([, , , files]) => files.length);
}

function show(value) {
  return JSON.stringify(value).slice(1, -1);
}

async function suite(tree, step, [name, folder, tests, files, concurrency]) {
  const failures = [];
  let counts, summaries = 0, invalid = false;
  const result = await step(name, "node", [
    "--test", `--test-concurrency=${concurrency}`,
    ...(folder === "cli" ? ["--require", "./test/safe-path-preload.mjs"] : []),
    "--test-reporter=tap", "--test-reporter-destination=stderr",
    `--test-reporter=${fileURLToPath(import.meta.url)}`, "--test-reporter-destination=stdout",
    ...files.map((file) => `./${tests}/${file}`),
  ], folder, (line) => {
    try {
      const entry = JSON.parse(line);
      if (entry.counts) {
        counts = entry.counts;
        summaries++;
      } else if (typeof entry.file === "string" && entry.names?.every((part) => typeof part === "string")) {
        failures.push({ ...entry, name: [relative(tree, entry.file), ...entry.names].join(" > ") });
      } else {
        invalid = true;
      }
    } catch {
      invalid = true;
    }
  });
  const hasCounts = summaries === 1 && PRINT.every((key) => Number.isSafeInteger(counts[key]) && counts[key] >= 0);
  const expectedExit = !result.problem || (result.problem === "exit 1" && failures.length > 0);
  const complete = !invalid && expectedExit && hasCounts && failures.length === counts.failed + counts.cancelled;
  return { name, counts: hasCounts ? counts : {}, failures, complete };
}

/** Report each failure and return reasons for failing the gate. */
export async function runTests(tree, step, baseline, log) {
  const problems = [];
  const total = Object.fromEntries(PRINT.map((key) => [key, 0]));
  for (const plan of plans(tree)) {
    const result = await suite(tree, step, plan);
    for (const key of PRINT) total[key] += result.counts[key] ?? 0;
    if (!result.complete) problems.push(`${result.name} gave incomplete results`);
    for (const { name, testFailure, aggregate } of result.failures) {
      if (aggregate) continue;
      const why = testFailure && baseline.get(name);
      if (why) {
        baseline.delete(name);
        log(`also fails on main (baseline): ${show(name)} (${show(why)})`);
      } else {
        log(`new: ${show(name)}`);
        problems.push(show(name));
      }
    }
  }
  log("Totals: " + PRINT.map((key) => `${total[key]} ${key}`).join(", "));
  return problems;
}
