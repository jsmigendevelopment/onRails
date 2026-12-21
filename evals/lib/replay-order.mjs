// Test order for an isolated replay (#3658 slice 2). The installed build skill stays test-first; only an evaluator's
// trusted assignment, in a workspace outside the checkout, for a routine task of an eligible replay manifest, can pick
// arm B (test-after). Nothing here reads the environment or obeys issue text: those never change production behavior.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

export const ASSIGNMENT_SCHEMA = "onrails/replay-assignment";
const TASK_SCHEMA = "onrails/replay-task";
/** Arm A observes the failure before the code; arm B saves the state, builds, then replays the test against it. */
const ARMS = { A: "test-first", B: "test-after" };
// The replay rules slice 1's manifest can carry that permit an exercise: eligible, or an explicit export.
const PERMITTED = new Set(["eligible", "explicit"]);
// Only routine work may take the alternative order. Bugs, core rules, sensitive and risky work, and anything not
// classified, keep the installed instructions.
const ROUTINE = "routine";
const RISKY_LANE = /^\s*\**lane:?\**:?[ \t]*\**risky\b/im;

/** Files and folders an exercise must leave as it found them: the installed skill, the profile, the ordinary scenario. */
export const PROTECTED = [
  ".agents/skills/build",
  ".claude/skills/build",
  "docs/profile.toml",
  "evals/scenarios/build-tdd-fence",
];

const sha256 = (text) => `sha256:${createHash("sha256").update(text).digest("hex")}`;
const isTable = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const installed = (reason) => ({ order: "test-first", source: "installed", arm: null, reason });

/** True when `inner` is `outer` or below it, comparing real paths so a symlink can't hide the checkout. */
function within(inner, outer) {
  if (!existsSync(outer)) return true; // no checkout to compare against: not provably isolated
  const rel = relative(realpathSync(outer), realpathSync(inner));
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

/** Why the manifest can't carry a treatment, or null. Its digest must still cover everything else in it. */
function manifestProblem(manifest) {
  if (!isTable(manifest) || manifest.schema !== TASK_SCHEMA || manifest.version !== 1) return "no replay task manifest";
  const { digest, ...rest } = manifest;
  if (digest !== sha256(JSON.stringify(rest))) return "the manifest was edited after export";
  if (!PERMITTED.has(manifest.replay)) return "the project does not permit replay";
  if (!Array.isArray(manifest.checks) || !manifest.checks.length) return "the manifest has no automated checks";
  if (RISKY_LANE.test(manifest.issue?.requirements ?? "")) return "the issue is in the risky lane";
  return null;
}

/**
 * The test order a build follows. `{ order: "test-first", source: "installed" }` unless every condition holds:
 * a trusted assignment for this exact manifest, a routine classification, and a workspace outside the checkout.
 */
export function selectOrder({ manifest, assignment, checkout, workspace }) {
  if (!isTable(assignment)) return installed("no evaluation assignment");
  if (assignment.schema !== ASSIGNMENT_SCHEMA || assignment.version !== 1) return installed("the assignment has no known schema");
  const problem = manifestProblem(manifest);
  if (problem) return installed(problem);
  if (assignment.task !== manifest.digest) return installed("the assignment names another task");
  if (assignment.classification !== ROUTINE) return installed("only routine work takes another order");
  if (!Object.hasOwn(ARMS, assignment.arm)) return installed("the assignment names no arm");
  if (typeof checkout !== "string" || typeof workspace !== "string" || !isAbsolute(workspace) || !existsSync(workspace)
    || !statSync(workspace).isDirectory() || within(workspace, checkout)) {
    return installed("the workspace is not an isolated folder outside the checkout");
  }
  return { order: ARMS[assignment.arm], source: "assignment", arm: assignment.arm, reason: "eligible isolated assignment" };
}

// One line per step. Both arms use these exact texts, so they differ only in where three of them sit.
const STEP = {
  save: (id) => `Save the starting state for ${id}: record \`git rev-parse HEAD\` and commit nothing yet.`,
  test: (id) => `Write the one test for ${id}, its title starting with the ID, asserting the expected value its proof names.`,
  replay: (id) => `Run that test once against the saved starting state (production files as saved, the new test kept) and observe the specified assertion failure: not an import error, a skip or another assertion.`,
  behavior: (id) => `Implement ${id}: the least code for this check only, nothing for the next one.`,
  green: (id) => `Run the ${id} test by name on the current state until it passes, then the tests already written.`,
  refactor: (id) => `Refactor names and repeats with every test green; no new behavior.`,
  cleanup: (id) => `Clean up ${id}: stop what you started for it and remove its scratch files before the next check.`,
};
const ORDER = {
  "test-first": ["save", "test", "replay", "behavior", "green", "refactor", "cleanup"],
  "test-after": ["save", "behavior", "test", "replay", "green", "refactor", "cleanup"],
};

/** The per-check instructions for an order, one check fully done before the next starts. */
export function renderInstructions({ manifest, order }) {
  const kinds = ORDER[order];
  if (!kinds) throw new Error(`unknown test order: ${order}`);
  const steps = manifest.checks.flatMap((c) => kinds.map((kind) => ({ check: c.id, kind, text: STEP[kind](c.id) })));
  const head = [
    "# Replay build instructions",
    "",
    "Build the task's checks one at a time, in this order. Everything else in the build skill holds: the fence, the checks, the review and the cleanup.",
    "",
    ...manifest.checks.map((c) => `- ${c.id} (level: ${c.level}). Expected value from: ${c.expectation}`),
    "",
  ];
  const body = manifest.checks.flatMap((c) => [
    `## ${c.id}`,
    "",
    ...steps.filter((s) => s.check === c.id).map((s) => `- ${s.text}`),
    "",
  ]);
  const tail = ["Then run the full checks once and open the work for review as the build skill says."];
  return { text: [...head, ...body, ...tail].join("\n"), steps };
}

/** Every file under the protected paths, with its bytes. */
function snapshot(checkout) {
  const files = new Map();
  const walk = (path) => {
    if (!existsSync(path)) return;
    if (statSync(path).isDirectory()) for (const name of readdirSync(path)) walk(join(path, name));
    else files.set(path, readFileSync(path));
  };
  for (const p of PROTECTED) walk(join(checkout, p));
  return files;
}

/** Put every protected path back as `before` had it; the paths it had to put back. */
function restore(checkout, before) {
  const after = snapshot(checkout);
  const restored = [];
  for (const [path, bytes] of before) {
    if (!after.has(path) || !after.get(path).equals(bytes)) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, bytes);
      restored.push(relative(checkout, path));
    }
  }
  for (const path of after.keys()) {
    if (!before.has(path)) {
      rmSync(path, { force: true });
      restored.push(relative(checkout, path));
    }
  }
  return restored.sort();
}

/**
 * One replay exercise: write the selected instructions into the workspace, call `run({ instructions, order, arm })`,
 * and afterwards, whatever happened, remove them and restore the installed skill, profile and ordinary scenario.
 */
export async function runExercise({ checkout, workspace, manifest, assignment, run }) {
  const picked = selectOrder({ manifest, assignment, checkout, workspace });
  const before = snapshot(checkout);
  const instructions = picked.source === "assignment" ? join(workspace, "replay-instructions.md") : null;
  try {
    if (instructions) writeFileSync(instructions, renderInstructions({ manifest, order: picked.order }).text);
    const result = await run({ instructions, order: picked.order, arm: picked.arm, reason: picked.reason });
    return { ...picked, result, restored: restore(checkout, before) };
  } catch (error) {
    // The run may throw anything, so nothing is attached to it: restore, then rethrow it unchanged.
    restore(checkout, before);
    throw error;
  } finally {
    if (instructions) rmSync(instructions, { force: true });
  }
}
