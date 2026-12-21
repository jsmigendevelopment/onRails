// Observed test cycles (#3658 slice 3): which automated checks of a replay task were tested, and whether each check's
// assigned test order was observed. The evaluation host captures the observations; this module maps them to checks,
// binds each red run to the check's prior state and exports ordered JSON Lines to a private evaluation sink. It never
// writes docs/evidence or anything else a merge check reads, so a replay record can't change a merge verdict.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Refusal } from "../../.agents/skills/issues/scripts/replay-manifest.mjs";
import { checkDestination } from "../../.agents/skills/issues/scripts/export-replay.mjs";
import { GREEN, RED, missingThing, parseTap, verdict } from "../../.agents/skills/pr-review/scripts/red-on-main-tap.mjs";

export const EVENT_SCHEMA = "onrails/replay-cycle-event";
export const CYCLE_SCHEMA = "onrails/replay-cycle";
export const VERSION = 1;
export const SINK_FILE = "replay-cycles.jsonl";

const ORDERS = ["test-first", "test-after"];
const KINDS = ["test-edit", "run", "implement"];
const OUTCOMES = ["pass", "fail", "skip"];
const FAILURES = ["assertion", "import", "error", "not-run"];
const DIGEST = /^sha256:[0-9a-f]{64}$/;
// An AC ID as a whole token: AC-1 never matches inside AC-10 or AC-1-2.
const AC_ID = /(?<![A-Za-z0-9-])AC-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*(?![A-Za-z0-9-])/g;

const refuse = (field, reason) => {
  throw new Refusal(field, reason);
};
const isTable = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const keyOf = (t) => `${t.file} › ${t.name}`;

/** The IDs a test title claims: the exact AC tokens before its first colon (the claim text after it is not read). */
export const titleIds = (name) => [...new Set(name.split(":")[0].match(AC_ID) ?? [])];

/**
 * Maps each automated ID to exactly one test. `tests` are runner observations ({ file, name }); a rerun of the same test
 * is the same test. Preview IDs need no test and may have one. `problems` names every invalid mapping, and an ID whose
 * mapping is invalid stays out of `mappings`.
 */
export function inventory({ checks, previews = [], tests }) {
  const unique = new Map(tests.map((t) => [keyOf(t), { file: t.file, name: t.name }]));
  const problems = [];
  const claims = new Map(checks.map((id) => [id, { single: [], several: [] }]));
  for (const [key, t] of unique) {
    const ids = titleIds(t.name);
    for (const id of ids.filter((i) => !claims.has(i) && !previews.includes(i))) {
      problems.push({ kind: "unknown", field: `tests.${key}`, reason: `claims ${id}, which is not an acceptance check of the task` });
    }
    const known = ids.filter((i) => claims.has(i));
    if (known.length > 1) problems.push({ kind: "several", field: `tests.${key}`, reason: `claims several checks: ${known.join(", ")}` });
    for (const id of known) claims.get(id)[known.length > 1 ? "several" : "single"].push(key);
  }
  const mappings = {};
  for (const [id, { single, several }] of claims) {
    if (single.length === 1) mappings[id] = unique.get(single[0]);
    else if (single.length > 1) problems.push({ kind: "duplicate", field: `checks.${id}`, reason: `${single.length} tests claim it: ${single.join("; ")}` });
    else if (several.length) problems.push({ kind: "ambiguous", field: `checks.${id}`, reason: "only a test that claims several checks covers it" });
    else problems.push({ kind: "missing", field: `checks.${id}`, reason: "no test claims it" });
  }
  return { mappings, previews: [...previews], problems, complete: problems.length === 0 };
}

/** One line per invalid mapping, for a person or a log. */
export const lint = (result) => result.problems.map((p) => `${p.field}: ${p.kind}, ${p.reason}`);

/** What a TAP report says the check's test did, by the red-on-main reader (#750): an outcome and a failure category. */
export function fromTap(text, id) {
  const said = verdict(id, parseTap(text), text, { tree: "/replay-tree", base: "the prior state" });
  if (said === RED) return { outcome: "fail", failure: "assertion" };
  if (said === GREEN) return { outcome: "pass", failure: null };
  if (said === null) return { outcome: "fail", failure: missingThing(text, "/replay-tree") ? "import" : "not-run" };
  if (/the test is skipped|\(todo\)/.test(said)) return { outcome: "skip", failure: null };
  return { outcome: "fail", failure: / is missing on /.test(said) ? "import" : "error" };
}

/**
 * The host adapter: observations in the host's recorded order become sequenced events. An observation is
 * { check, at, kind, test, state, outcome?, failure?, assertion?, tap? }; `state` is the digest of the production code
 * the event saw, and a run that carries a TAP report is classified from it. A malformed observation is refused by field.
 */
export function fromHost(observations, { run }) {
  return observations.map((o, i) => {
    const where = `observations.${i + 1}`;
    if (!isTable(o) || typeof o.check !== "string") refuse(`${where}.check`, "is not an acceptance check ID");
    if (!KINDS.includes(o.kind)) refuse(`${where}.kind`, `is not one of ${KINDS.join(", ")}`);
    if (!DIGEST.test(o.state ?? "")) refuse(`${where}.state`, "is not a sha256 state digest");
    const time = Date.parse(o.at);
    if (!Number.isFinite(time)) refuse(`${where}.at`, "is not a time");
    if (o.kind !== "implement" && !(isTable(o.test) && typeof o.test.name === "string")) refuse(`${where}.test`, "names no test");
    let { outcome = null, failure = null } = o;
    if (o.kind === "run" && typeof o.tap === "string") ({ outcome, failure } = fromTap(o.tap, o.check));
    if (o.kind === "run" && !OUTCOMES.includes(outcome)) refuse(`${where}.outcome`, `is not one of ${OUTCOMES.join(", ")}`);
    if (outcome === "fail" && !FAILURES.includes(failure)) refuse(`${where}.failure`, `is not one of ${FAILURES.join(", ")}`);
    return { schema: EVENT_SCHEMA, version: VERSION, run, check: o.check, seq: i + 1, time: new Date(time).toISOString(),
      test: o.test ? { file: o.test.file ?? null, name: o.test.name } : null, state: o.state, kind: o.kind,
      outcome: o.kind === "run" ? outcome : null, failure: outcome === "fail" ? failure : null,
      assertion: outcome === "fail" && DIGEST.test(o.assertion ?? "") ? o.assertion : null };
  });
}

const RED_REASONS = {
  pass: ["green-baseline", "the test passed on the prior state, so it shows no failure"],
  skip: ["skipped", "the test was skipped on the prior state"],
  import: ["import-error", "the run on the prior state failed to load a file, not on the assertion"],
  error: ["error", "the run on the prior state failed with an error, not the assertion"],
  "not-run": ["not-run", "the runner never ran the test on the prior state"],
};

/** Why the red run doesn't show the expected assertion on the prior state, or null when it does. */
function redProblem(red, expect) {
  if (red.outcome !== "fail") return RED_REASONS[red.outcome];
  if (red.failure !== "assertion") return RED_REASONS[red.failure];
  if (expect && red.assertion !== expect) return ["unrelated-assertion", "an assertion failed, but not the one the task names for this check"];
  return null;
}

/** Why the trace's order breaks the assigned order, or null. */
function orderProblem(order, red, events) {
  const implemented = events.find((e) => e.kind === "implement");
  if (!implemented) return ["no-implementation", "no implementation of the check was observed"];
  if (order === "test-first" && red.seq > implemented.seq) return ["order", "the red run came after the implementation, but the arm is test-first"];
  if (order === "test-after") {
    const firstEdit = events.find((e) => e.kind === "test-edit");
    if (red.seq < implemented.seq || (firstEdit && firstEdit.seq < implemented.seq)) {
      return ["order", "the test came before the implementation, but the arm is test-after"];
    }
  }
  return null;
}

/**
 * One check's cycle against its assignment { run, check, order, prior, test, expect? }. The red run must be the check's
 * own test failing on its assertion on the prior state (`expect`, when given, names that assertion), in the arm's order,
 * and a green run must follow on another state. Noncompliance is `adherence`; `correct` is the last run's result alone.
 */
export function validateCycle(assignment, allEvents) {
  const { run, check, order, prior, test } = assignment;
  if (!ORDERS.includes(order)) refuse("order", `is not one of ${ORDERS.join(", ")}`);
  if (!DIGEST.test(prior ?? "")) refuse("prior", "is not a sha256 state digest");
  const events = allEvents.filter((e) => e.run === run && e.check === check).sort((a, b) => a.seq - b.seq);
  const reasons = [];
  const add = (found) => found && reasons.push({ code: found[0], reason: found[1] });
  const backwards = events.find((e, i) => i > 0 && Date.parse(e.time) < Date.parse(events[i - 1].time));
  if (backwards) add(["time-reversed", `event ${backwards.seq} is timed before the event recorded ahead of it`]);
  const runs = events.filter((e) => e.kind === "run" && e.test?.name === test.name && e.test?.file === test.file);
  const red = runs.find((e) => e.state === prior);
  if (!red) add(runs.some((e) => e.outcome === "fail") ? ["wrong-state", "the test failed only on a state other than the prior one"]
    : ["missing-red", "no run of the test on the prior state was observed"]);
  else if (!backwards) add(redProblem(red, assignment.expect) ?? orderProblem(order, red, events));
  const last = runs.at(-1);
  const green = red && runs.find((e) => e.seq > red.seq && e.state !== prior && e.outcome === "pass");
  if (red && !backwards && !reasons.length && !green) add(["no-green", "no passing run followed on the implemented state"]);
  return { schema: CYCLE_SCHEMA, version: VERSION, run, check, order, prior, test: { file: test.file, name: test.name },
    adherence: reasons.length ? "unconfirmed" : "confirmed", reasons,
    correct: last && last.state !== prior ? last.outcome === "pass" : null, events };
}

/** The records as ordered JSON Lines: each cycle's events by sequence, then its verdict line. */
export function toJsonLines(cycles) {
  const sorted = [...cycles].sort((a, b) => (a.run < b.run ? -1 : a.run > b.run ? 1 : a.check < b.check ? -1 : a.check > b.check ? 1 : 0));
  const lines = sorted.flatMap(({ events, ...verdictLine }) => [...events.map((e) => JSON.stringify(e)), JSON.stringify(verdictLine)]);
  return lines.length ? `${lines.join("\n")}\n` : "";
}

/** Write the JSON Lines once to the private sink folder, outside any checkout. Same bytes again is fine; others refuse. */
export function exportCycles(text, { sink, checkout }) {
  let target;
  try {
    target = checkDestination(sink, checkout);
  } catch (error) {
    if (error instanceof Refusal) refuse("sink", "give a private folder outside the checkout and outside any git work tree");
    throw error;
  }
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const file = join(target, SINK_FILE);
  if (existsSync(file)) {
    if (readFileSync(file, "utf8") === text) return file;
    refuse("sink", `a different ${SINK_FILE} is already there; choose an empty folder`);
  }
  writeFileSync(file, text, { mode: 0o600, flag: "wx" });
  chmodSync(file, 0o600);
  return file;
}
