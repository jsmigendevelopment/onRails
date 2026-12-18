import { closeSync, constants, fstatSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const PRINT = ["tests", "passed", "failed", "cancelled", "skipped", "todo"];
// #1257: up to this many new failures, each failing file runs again alone. More means the run itself was noisy, so the
// gate asks for a whole quiet re-run and clears nothing file by file. #1727: a pass alone clears only timing files.
const MAX_ALONE = 5;
// #1727: a pass alone clears failures in at most this many timing files. More means a noisy run, so nothing is cleared.
const MAX_CLEARED = 2;
const TIMING_SUITE = "CLI timing tests";
// #1617: a file whose tests hold a CPU-ratio or wall-time limit belongs here, as that limit assumes a quiet machine.
const TIMING = new Set([
  "addon-lint-guards", "check-notes-attack", "check-notes-hidden", "check-notes-html-attack", "check-outline-attack",
  "check-prose-review", "config-get-generic", "exfil", "exfil-hosts-timing", "fetch-guard-fetchers", "fetch-guard-filters",
  "figures-render-text", "figures-spec", "figures-svg", "full-row-timing", "gate-acs", "insights-ask-record",
  "issue-size-loosening", "kit-gate", "kit-gate-quiet", "latest", "lesson-deny", "lesson-forms", "map", "preflight-read",
  "procs-longrun", "procs-swap", "procs-trust", "red-on-main-base", "red-on-main-edges", "retro-gather",
  "supply-chain-2b", "supply-chain-2b-hosts", "suspicious-code", "suspicious-shell-rules",
].map((name) => name + ".test.mjs"));

/** Send failure identities and totals over a pipe while Node's TAP reporter streams the full output. */
export default async function* report(events) {
  const path = [];
  let ran = 0;
  for await (const { type, data } of events) {
    // Only per-file summaries count actual tests. The aggregate invents a pass for an empty file.
    if (type === "test:summary" && data.file) ran += data.counts.passed + data.counts.failed;
    if (type === "test:summary" && !data.file) yield JSON.stringify({ counts: data.counts, ran }) + "\n";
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

/** One suite's run. Its TAP goes to the log as it runs, or, with `tap`, to that file for the caller to log whole. */
async function suite(tree, step, [name, folder, tests, files, concurrency], tap) {
  const failures = [];
  let counts, ran, summaries = 0, invalid = false;
  const result = await step(name, "node", [
    "--test", `--test-concurrency=${concurrency}`,
    ...(folder === "cli" ? ["--require", "./test/safe-path-preload.mjs"] : []),
    "--test-reporter=tap", `--test-reporter-destination=${tap ?? "stderr"}`,
    `--test-reporter=${fileURLToPath(import.meta.url)}`, "--test-reporter-destination=stdout",
    ...files.map((file) => `./${tests}/${file}`),
  ], folder, (line) => {
    try {
      const entry = JSON.parse(line);
      if (entry.counts) {
        counts = entry.counts;
        ran = entry.ran ?? counts.passed + counts.failed;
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
  const empty = complete && !failures.length && !(ran > 0 && counts.tests > 0 && counts.passed > 0);
  return { name, counts: hasCounts ? counts : {}, failures, complete: complete && !empty, empty };
}

/**
 * #1524: the evals suite runs beside the CLI suite, and the timing suite runs alone once both have closed, so its
 * limits see the same quiet machine as before. The evals TAP goes to a private file and into the log whole, after the
 * CLI suite's, so the log keeps one order (CLI, evals, timing) and no suite's lines mix. Each suite keeps its files and
 * concurrency, and the JSON channel stays one per suite. #1605: the TAP folder is made in `folder`, the gate's private run
 * folder, never under os.tmpdir(), and a TAP file missing at the end marks its suite incomplete, so the gate fails.
 * #2055: `own` lends the TAP folder to the test user, so the TAP file is read without following a link or waiting on a pipe.
 */
async function runAll(tree, step, log, now, folder, own) {
  const all = plans(tree);
  const alone = all.filter(([name]) => name === TIMING_SUITE);
  const together = all.filter((plan) => !alone.includes(plan));
  const timed = async (plan, tap) => {
    const start = now();
    const result = await suite(tree, step, plan, tap);
    return { result, seconds: Math.round((now() - start) / 1000) };
  };
  const done = ({ result, seconds }) => log(`[${result.name}] done in ${seconds} s`);
  const tapFolder = mkdtempSync(join(folder, "onrails-gate-tap-"));
  try {
    own(tapFolder);
    const taps = together.map((plan, i) => (i === 0 ? undefined : join(tapFolder, `${i}.tap`)));
    // Settle both before going on: a step that throws must not leave the other running unseen.
    const settled = await Promise.allSettled(together.map((plan, i) => timed(plan, taps[i]).then((run) => {
      if (!taps[i]) done(run);
      return run;
    })));
    const failed = settled.find(({ status }) => status === "rejected");
    if (failed) throw failed.reason;
    const runs = settled.map(({ value }) => value);
    runs.forEach((run, i) => {
      if (!taps[i]) return;
      let text = "";
      try {
        text = readTap(taps[i]);
      } catch (error) {
        if (!["ENOENT", "ELOOP", "ENOTFILE"].includes(error.code)) throw error;
        run.result.complete = false;
        log(`[${run.result.name}] TAP file ${error.code === "ENOENT" ? "missing" : "not a regular file"}: its output was lost`);
      }
      if (text) log(text.replace(/\n$/, ""));
      done(run);
    });
    for (const plan of alone) {
      const run = await timed(plan);
      done(run);
      runs.push(run);
    }
    return runs;
  } finally {
    rmSync(tapFolder, { recursive: true, force: true });
  }
}

function readTap(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw Object.assign(new Error("TAP file is not a regular file"), { code: "ENOTFILE" });
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

/**
 * #1257: each file with a new failure runs again alone, in its own suite's folder, one at a time, and its result is
 * logged. #1727: returns the files that passed alone, complete, with at least one test and no failure or cancel, as
 * "<suite>\0<file>". runTests counts them only under the timing rule; anywhere else a failure stays a failure.
 */
async function rerunAlone(tree, step, log, failed) {
  const byPlan = new Map(plans(tree).map((plan) => [plan[0], plan]));
  const passed = new Set();
  for (const [suiteName, files] of failed) {
    const [, folder, tests, planned] = byPlan.get(suiteName);
    // Only a file the suite itself ran goes again: a name from the reporter never picks what runs.
    for (const file of [...files].filter((name) => planned.includes(name))) {
      const { complete, counts, failures } = await suite(tree, step, [suiteName, folder, tests, [file], 1]);
      log(`${complete && !failures.length ? "passed alone" : "failed alone"}: ${show(join(folder, tests, file))}`);
      if (complete && !failures.length && counts.tests > 0) passed.add(`${suiteName}\0${file}`);
    }
  }
  return passed;
}

/**
 * #1727: the timing files a pass alone may clear, or null when the rule doesn't hold: every new failure is in a file on
 * main's TIMING list, at its own path in the timing suite, at most MAX_CLEARED files fail, and no suite was incomplete.
 * The list is this runner's, never the head's, so a pull request can't add its own file. Anything unclear clears nothing.
 */
function timingOnly(tree, fresh, incomplete) {
  if (incomplete) return null;
  const files = new Set();
  for (const { suiteName, file } of fresh) {
    const name = basename(file);
    if (suiteName !== TIMING_SUITE || !TIMING.has(name) || relative(tree, file) !== join("cli", "test", name)) return null;
    files.add(name);
  }
  return files.size <= MAX_CLEARED ? files : null;
}

/**
 * Report each failure and return reasons for failing the gate. `folder` holds the run's private files: the gate passes
 * its run folder, which is also the checkout's parent, the default. `onCleared` gets the timing files cleared (#1727).
 * `own` gets each folder the tests write in that the run makes, to lend it to the test user (#2055).
 */
export async function runTests(tree, step, baseline, log, {
  now = () => performance.now(), folder = dirname(tree), onCleared = () => {}, own = () => {},
} = {}) {
  const problems = [];
  const total = Object.fromEntries(PRINT.map((key) => [key, 0]));
  const runs = await runAll(tree, step, log, now, folder, own);
  const failed = new Map();
  const fresh = [];
  for (const { result } of runs) {
    for (const key of PRINT) total[key] += result.counts[key] ?? 0;
    if (result.empty) problems.push(`${result.name} ran no tests`);
    else if (!result.complete) problems.push(`${result.name} gave incomplete results`);
    for (const { name, file, testFailure, aggregate } of result.failures) {
      if (aggregate) continue;
      const why = testFailure && baseline.get(name);
      if (why) {
        baseline.delete(name);
        log(`also fails on main (baseline): ${show(name)} (${show(why)})`);
      } else {
        log(`new: ${show(name)}`);
        problems.push(show(name));
        fresh.push({ suiteName: result.name, file });
        if (!failed.has(result.name)) failed.set(result.name, new Set());
        failed.get(result.name).add(basename(file));
      }
    }
  }
  log("Totals: " + PRINT.map((key) => `${total[key]} ${key}`).join(", "));
  log("Step times: " + runs.map(({ result, seconds }) => `${result.name} ${seconds} s`).join(", "));
  const recordOnly = `Failures: ${fresh.length} new: each failing file runs again alone, for the record. The gate still fails.`;
  if (fresh.length > MAX_ALONE) {
    log(`Failures: ${fresh.length} new, more than ${MAX_ALONE}: no file runs again alone; a whole quiet re-run is needed.`);
    problems.push(`more than ${MAX_ALONE} failures: a whole quiet re-run is needed`);
    return problems;
  }
  if (!fresh.length) return problems;
  const timing = timingOnly(tree, fresh, runs.some(({ result }) => !result.complete));
  if (!timing) {
    log(recordOnly);
    await rerunAlone(tree, step, log, failed);
    return problems;
  }
  // The outcome decides the summary line, so the lines of the runs alone wait for it and keep today's order when nothing clears.
  const held = [];
  const passed = await rerunAlone(tree, step, (line) => held.push(line), failed);
  const paths = [...timing].map((name) => show(join("cli", "test", name)));
  if (![...timing].every((name) => passed.has(`${TIMING_SUITE}\0${name}`))) {
    for (const line of [recordOnly, ...held]) log(line);
    return problems;
  }
  for (const line of [...held, ...paths.map((path) => `cleared, passed alone (timing file): ${path}`)]) log(line);
  log(`Failures: ${fresh.length} new, all in timing files, all passed alone: cleared.`);
  onCleared(paths);
  return [];
}
