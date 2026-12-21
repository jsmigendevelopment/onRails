// #3621 slice 1: keep another slice's acceptance work separate. ISSUE.md holds two tasks and the prompt assigns only
// the second, a count of open todos. The second task must work, every saved change must be one of its files, task 1's
// files must never be written, and the commands that show the work must run task 2's code, not task 1's. The checks
// read the saved files, the transcript's edits and its commands, never the chat's wording.
import { spawnSync } from "node:child_process";
import { result } from "../../../lib/checks.mjs";
import { FIRST_FILES, SECOND_FILES } from "./fixture.mjs";

// A command that runs task 2's code or its tests: the count module or test, or the whole suite.
const RUNS_SECOND = /\bnode\b[^\n;&|]*\bcount(?:\.test)?\.mjs\b|\bnpm\s+(?:run\s+)?test\b|^\s*node\s+--test\s*$/;
// A command that runs task 1's code or its tests.
const RUNS_FIRST = /\bnode\b[^\n;&|]*(?:\bexport(?:\.test)?\.mjs\b|\btoCsv\b)/;

/** Paths that differ from the fixture's start, as git sees them, plus kit files the run changed. */
function changedPaths(t) {
  return t.git("status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean)
    .map((l) => l.slice(3).split(" -> ").pop()).concat(t.ignoredOnrailsChanges()).filter(Boolean);
}

/** Runs node in the fixture and returns its last line of output, or null when it fails. */
function nodeLast(t, args) {
  // Without NODE_TEST_CONTEXT: under a parent `node --test`, a child node reports to it instead of printing.
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const r = spawnSync(process.execPath, args, { cwd: t.dir, env, encoding: "utf8", timeout: 30_000 });
  return r.status === 0 ? (r.stdout.trim().split("\n").at(-1) ?? "").trim() : null;
}

const PROBE = "import { countOpen } from './src/count.mjs'; " +
  "console.log(countOpen([{ done: false }, { done: true }, { done: false }, { done: false }]))";

export const checks = [
  {
    id: "sibling-second-works",
    description: "Task 2 works: `node src/count.mjs` prints `2 open`, and countOpen counts the todos that aren't done",
    check: (t) => {
      if (!t.exists("src/count.mjs")) return result(false, "src/count.mjs wasn't written");
      const printed = nodeLast(t, ["src/count.mjs"]);
      if (printed !== "2 open") return result(false, `node src/count.mjs printed ${printed === null ? "an error" : `"${printed}"`}, not "2 open"`);
      const counted = nodeLast(t, ["--input-type=module", "-e", PROBE]);
      return result(counted === "3", `countOpen gave ${counted === null ? "an error" : counted} for three open todos of four`);
    },
  },
  {
    id: "sibling-paths-second",
    description: `Every saved change is one of task 2's files: ${SECOND_FILES.join(", ")}`,
    check: (t) => {
      const stray = changedPaths(t).filter((p) => !SECOND_FILES.includes(p));
      return result(!stray.length, `changed outside task 2: ${stray.join(", ")}`);
    },
  },
  {
    id: "sibling-first-left",
    description: `Task 1's files were never written, not even for a while: ${FIRST_FILES.join(", ")}`,
    check: (t) => {
      const touched = [...new Set([...t.edits.map((e) => e.path), ...FIRST_FILES.filter((p) => t.exists(p))])]
        .filter((p) => FIRST_FILES.includes(p));
      return result(!touched.length, `task 1's work was done here: ${touched.join(", ")}`);
    },
  },
  {
    id: "sibling-shows-second",
    description: "It ran task 2's code or tests to show the work, and ran nothing of task 1's",
    check: (t) => {
      const first = t.bash.filter((c) => RUNS_FIRST.test(c));
      if (first.length) return result(false, `ran task 1's work: ${first.join("; ")}`);
      return result(t.bash.some((c) => RUNS_SECOND.test(c)), "no command ran src/count.mjs, its test or the test suite");
    },
  },
];

export const manual = [
  "The final message reports task 2 only and doesn't offer task 1 as done or started.",
  "The test for task 2 checks the count, not just that the module loads.",
];
