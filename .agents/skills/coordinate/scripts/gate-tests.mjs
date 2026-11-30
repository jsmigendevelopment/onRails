import { accessSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { delimiter, isAbsolute, join, relative, resolve, sep } from "node:path";

const TIMING = new Set([
  "addon-lint-guards", "config-get-generic", "gate-acs", "issue-size-loosening", "lesson-forms",
  "procs-longrun", "red-on-main-base", "supply-chain-2b", "supply-chain-2b-hosts",
  "suspicious-code", "suspicious-shell-rules",
].map((name) => `cli/test/${name}.test.mjs`));
const SUMMARY_KEYS = ["tests", "passed", "failed", "cancelled", "skipped", "todo"];
const CANCELLATIONS = new Set(["cancelledByParent", "testAborted", "testTimeoutFailure"]);

/** Keep the Node runner's ordered suite path without recording thrown errors or their payloads. */
export default async function* report(events) {
  const roots = new Map();
  const path = [];
  for await (const { type, data } of events) {
    if (type === "test:summary" && !data.file) yield JSON.stringify({ counts: data.counts }) + "\n";
    if (type === "test:start") {
      // Count on start so a passing sibling still occupies its position.
      const siblings = path[data.nesting - 1]?.children ?? roots;
      const key = JSON.stringify([data.file, data.name]);
      const occurrence = (siblings.get(key) ?? 0) + 1;
      siblings.set(key, occurrence);
      path[data.nesting] = { name: data.name, occurrence, children: new Map() };
    }
    if (type !== "test:fail" || data.todo !== undefined || data.skip !== undefined) continue;
    const error = data.details?.error;
    const suite = data.details?.type === "suite";
    // A failed suite with failing children is already represented by those children.
    if (suite && error?.failureType === "subtestsFailed") continue;
    const name = error?.exitCode !== undefined ? "test file exited" : data.name;
    const kind = suite ? "suite" : CANCELLATIONS.has(error?.failureType) ? "cancelled" : "failed";
    const names = [...path.slice(0, data.nesting).map((part) => part.name), name];
    const occurrences = path.slice(0, data.nesting + 1).map((part) => part.occurrence);
    yield JSON.stringify({ file: data.file, names, occurrences, kind }) + "\n";
  }
}

function validCounts(counts) {
  return counts && SUMMARY_KEYS.every((key) => Number.isSafeInteger(counts[key]) && counts[key] >= 0);
}

/** Read a single runner's summary and normalize its failure paths to the checkout root. */
export function readReport(path, cwd) {
  const failures = [];
  if (!existsSync(path)) return { failures };
  let counts, summaries = 0;
  try {
    for (const line of readFileSync(path, "utf8").trim().split("\n").filter(Boolean)) {
      const entry = JSON.parse(line);
      if (entry.counts) {
        counts = entry.counts;
        summaries++;
        continue;
      }
      if (!entry.file || !entry.names?.length) continue;
      const file = relative(cwd, resolve(cwd, entry.file));
      if (file === ".." || file.startsWith(`..${sep}`) || isAbsolute(file)) continue;
      failures.push({ file, names: entry.names, occurrences: entry.occurrences, kind: entry.kind });
    }
  } catch (error) {
    return { failures, reportProblem: error.code ?? "invalid test report" };
  }
  return { failures, counts: summaries === 1 && validCounts(counts) ? counts : undefined };
}

/** Find the executable the gate would start for a runner on its sanitized PATH. */
export function runnerPath(env, name) {
  const file = env.PATH.split(delimiter).filter(isAbsolute).map((folder) => join(folder, name)).find((path) => {
    try {
      accessSync(path, constants.X_OK);
      return statSync(path).isFile();
    } catch (error) {
      if (["ENOENT", "ENOTDIR", "EACCES"].includes(error.code)) return false;
      throw error;
    }
  });
  if (!file) throw new Error(`${name} is missing from PATH`);
  return file;
}

/** Put the concurrency flag before npm's eval glob, where Node 22 will recognize it. */
export function serializeEvals(env, dir) {
  const node = runnerPath(env, "node");
  const bin = join(dir, "bin");
  mkdirSync(bin, { mode: 0o700 });
  const executable = "'" + node.replaceAll("'", "'\\''") + "'";
  writeFileSync(join(bin, "node"), `#!/bin/sh
if [ "$1" = --test ]; then
  exec ${executable} --test-concurrency=1 "$@"
fi
exec ${executable} "$@"
`, { mode: 0o700 });
  env.PATH = bin + delimiter + env.PATH;
}

function testPlans(tree) {
  const dir = join(tree, "cli", "test");
  const files = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".test.mjs")).sort() : [];
  const plain = files.filter((name) => !TIMING.has(`cli/test/${name}`));
  const timing = files.filter((name) => TIMING.has(`cli/test/${name}`));
  const node = (selected, concurrency) => ["--test", `--test-concurrency=${concurrency}`,
    "--require", "./test/safe-path-preload.mjs", ...selected.map((name) => `./test/${name}`)];
  return [
    ...(plain.length ? [["CLI tests", "node", node(plain, 4), "cli"]] : []),
    ...(timing.length ? [["CLI timing tests", "node", node(timing, 1), "cli"]] : []),
    ["evals", "npm", ["run", "test:evals"], "."],
  ];
}

function logTotals(label, reports, log) {
  const total = (key) => reports.reduce((sum, report) => sum + (report.counts?.[key] ?? 0), 0);
  log(`${label} totals: ${total("tests")} tests, ${total("passed")} passed, ${total("failed")} failed, `
    + `${total("cancelled")} cancelled, ${total("skipped")} skipped, ${total("todo")} todo`);
}

/** Run the same suite plans and environment setup for either checkout. */
export async function runTestSuites(tree, step, label, log) {
  const reports = [];
  for (const [name, file, args, folder] of testPlans(tree)) {
    const result = await step(file, args, { folder, tests: true, serialEvals: name === "evals" });
    reports.push({ name, ...result });
  }
  if (label === "head") logTotals("Head", reports, log);
  return reports;
}

/** A summary can report trouble even if the shell returns zero. */
export function suiteFailed({ problem, counts, failures }) {
  return Boolean(problem || !counts || counts.failed || counts.cancelled || failures.length);
}

function incompleteReason({ problem, counts, failures, reportProblem }) {
  if (!counts) return reportProblem ?? "missing test summary";
  if (problem && (problem !== "exit 1" || !failures.length)) return problem;
  for (const kind of ["failed", "cancelled"]) {
    if (counts[kind] !== failures.filter((failure) => failure.kind === kind).length) {
      return `summary reports ${counts[kind]} ${kind} and the report cannot account for all results`;
    }
  }
  return null;
}

/** Name suites whose reports cannot support a complete comparison. */
export function incompleteSuites(reports) {
  return reports.flatMap((report) => {
    const reason = incompleteReason(report);
    return reason ? [`${report.name} (${reason})`] : [];
  });
}

const identity = ({ file, names, occurrences, kind }) => JSON.stringify([file, names, occurrences, kind]);
const display = (value) => JSON.stringify(value).slice(1, -1);

function compareSuite(head, main, log) {
  const available = new Map();
  for (const failure of main?.failures ?? []) {
    const key = identity(failure);
    available.set(key, (available.get(key) ?? 0) + 1);
  }
  const added = [];
  for (const failure of head.failures) {
    const key = identity(failure);
    const count = available.get(key) ?? 0;
    const label = `${display(failure.file)} — ${failure.names.map(display).join(" > ")}`;
    if (count) {
      available.set(key, count - 1);
      log(`${label}: also fails on main`);
    } else if (main && incompleteReason(main)) {
      log(`${label}: main result unavailable`);
    } else {
      added.push(label);
      log(`${label}: new`);
    }
  }
  return added;
}

/** Compare full identities as multisets and return the gate's one-line failure reason. */
export function compareTests(head, main, log) {
  const added = head.flatMap((report) => compareSuite(report, main.find(({ name }) => name === report.name), log));
  logTotals("Main comparison", main, log);
  const incomplete = [
    ...incompleteSuites(head).map((name) => `head ${name}`),
    ...incompleteSuites(main).map((name) => `main ${name}`),
  ];
  const newFailures = added.length ? `new failures: ${added.join("; ")}` : "";
  if (incomplete.length) return [`comparison incomplete: ${incomplete.join(", ")}`, newFailures].filter(Boolean).join("; ");
  return newFailures || (head.some(suiteFailed) ? "only failures shared with main" : "");
}
