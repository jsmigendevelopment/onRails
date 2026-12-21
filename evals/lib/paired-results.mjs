// Paired replay results (#3658 slice 5): an external runner's attempt deliveries in, one comparable result per
// assigned issue out. The runner supplies the candidate and the blind receipts; this adapter only binds, freezes and
// counts them. Each result keeps every attempt, so a duplicate delivery or a repeated pilot never inflates the sample.
import { createHash } from "node:crypto";

export const SCHEMA = "onrails/paired-result";
export const VERSION = 1;
export const ATTEMPT_SCHEMA = "onrails/replay-attempt";

const ARMS = ["A", "B"];
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

const sha256 = (text) => `sha256:${createHash("sha256").update(text).digest("hex")}`;
const isTable = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value) => Number.isSafeInteger(value) && value >= 1;
/** Stable JSON: keys sorted, so two deliveries of the same record give the same bytes whatever their key order. */
const canonical = (value) => JSON.stringify(value, (_, v) => (isTable(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

/** The analysis identity of a replay task: one per underlying issue (and slice), whatever base or pair carried it. */
export const analysisOf = (task) => sha256(canonical(["onrails/paired-analysis", task.issue.digest, task.issue.slice ?? null]));

/** Why a delivery can't be placed in any result, or null. Names the field and a fixed reason, never delivery text. */
function identityProblem(d, tasks) {
  if (!isTable(d) || d.schema !== ATTEMPT_SCHEMA || d.version !== 1) return ["schema", `is not ${ATTEMPT_SCHEMA} version 1`];
  if (!DIGEST.test(d.task ?? "") || !tasks.has(d.task)) return ["task", "is not the digest of a known replay manifest"];
  if (!ID.test(d.pair ?? "")) return ["pair", "is not an opaque identifier"];
  if (!ARMS.includes(d.arm)) return ["arm", "is not A or B"];
  if (!isCount(d.replicate)) return ["replicate", "is not a positive whole number"];
  if (!isCount(d.attempt)) return ["attempt", "is not a positive whole number"];
  if (typeof d.pilot !== "boolean") return ["pilot", "is not true or false"];
  return null;
}

const keyOf = (d) => `${d.pair}/${d.arm}/${d.replicate}/${d.attempt}`;

/** Every delivery grouped into results per analysis identity, and the diagnostics that belong to no result. */
export function collectResults(deliveries, { tasks = [] } = {}) {
  const known = new Map(tasks.map((t) => [t.digest, t]));
  const diagnostics = [];
  const groups = new Map();
  for (const d of deliveries) {
    const problem = identityProblem(d, known);
    if (problem) {
      diagnostics.push({ field: problem[0], reason: problem[1], delivery: sha256(canonical(d ?? null)) });
      continue;
    }
    const analysis = analysisOf(known.get(d.task));
    if (!groups.has(analysis)) groups.set(analysis, { analysis, seen: new Map(), diagnostics: [] });
    const group = groups.get(analysis);
    const key = keyOf(d);
    const digest = sha256(canonical(d));
    const first = group.seen.get(key);
    if (!first) group.seen.set(key, { digest, delivery: structuredClone(d) });
    else if (first.digest !== digest) group.diagnostics.push({ field: `attempts.${key}`, reason: "was delivered twice with different contents" });
  }
  const results = [...groups.values()].sort((a, b) => (a.analysis < b.analysis ? -1 : 1)).map(resultOf);
  return { results, diagnostics };
}

const byAttempt = (a, b) => a.replicate - b.replicate || a.attempt - b.attempt;

/** One analysis identity's result: the assigned pair's arms, scored on their first handoff, and the whole history. */
function resultOf({ analysis, seen, diagnostics }) {
  const all = [...seen.values()].map((s) => ({ ...s.delivery, digest: s.digest }));
  const history = all.map((d) => ({ pair: d.pair, arm: d.arm, replicate: d.replicate, attempt: d.attempt, pilot: d.pilot,
    task: d.task, digest: d.digest })).sort((a, b) => (a.pair < b.pair ? -1 : a.pair > b.pair ? 1 : a.arm < b.arm ? -1 : a.arm > b.arm ? 1 : byAttempt(a, b)));
  const assigned = [...new Set(all.filter((d) => !d.pilot).map((d) => d.pair))].sort();
  if (assigned.length !== 1) diagnostics.push({ field: "pair", reason: assigned.length ? "more than one assigned pair names this issue" : "no assigned pair, only pilot attempts" });
  const pair = assigned.length === 1 ? assigned[0] : null;
  const mine = all.filter((d) => d.pair === pair && !d.pilot);
  const tasks = new Set(mine.map((d) => d.task));
  if (tasks.size > 1) diagnostics.push({ field: "task", reason: "the assigned pair mixes replay manifests" });
  const arms = {};
  for (const arm of ARMS) {
    const ofArm = mine.filter((d) => d.arm === arm);
    if (pair && !ofArm.length) diagnostics.push({ field: `arms.${arm}`, reason: "has no attempt record" });
    const replicates = [...new Set(ofArm.map((d) => d.replicate))].sort((a, b) => a - b);
    arms[arm] = { replicates: replicates.map((r) => replicateOf(arm, r, ofArm.filter((d) => d.replicate === r).sort(byAttempt), diagnostics)) };
  }
  return { schema: SCHEMA, version: VERSION, analysis, task: tasks.size === 1 ? [...tasks][0] : null, pair,
    certified: diagnostics.length === 0, diagnostics, arms, history };
}

const KINDS = ["hidden", "regression", "gate", "review", "adherence"];
const USAGE = ["costUsd", "inputTokens", "outputTokens", "wallMs"];

/** The recorded outcome of one kind of evidence: true, false, or null when it was not recorded. */
const outcomeOf = (d, kind) => (typeof d.grades?.[kind]?.outcome === "boolean" ? d.grades[kind].outcome : null);

/** Behaviour correctness of one attempt: hidden cases and regressions both pass. No submission is never correct. */
function correctOf(d) {
  if (d.status !== "submitted") return false;
  const hidden = outcomeOf(d, "hidden");
  const regression = outcomeOf(d, "regression");
  if (hidden === false || regression === false) return false;
  return hidden && regression ? true : null;
}

/** Spending summed over attempts. A field nobody measured stays null, never 0; `unknown` names the gaps. */
function usageOf(attempts) {
  const total = { unknown: [] };
  for (const field of USAGE) {
    const values = attempts.map((d) => d.usage?.[field]);
    const known = values.filter((v) => typeof v === "number" && Number.isFinite(v) && v >= 0);
    total[field] = known.length ? known.reduce((sum, v) => sum + v, 0) : null;
    if (known.length < values.length) total.unknown.push(field);
  }
  return total;
}

/** One replicate of one arm: its first handoff frozen, and the repairs after it. */
function replicateOf(arm, replicate, attempts, diagnostics) {
  const where = `arms.${arm}.replicates.${replicate}`;
  attempts.forEach((d, i) => {
    if (d.attempt !== i + 1) diagnostics.push({ field: `${where}.attempts`, reason: `attempt ${i + 1} is missing, so the history has a gap` });
  });
  const [first] = attempts;
  const correct = correctOf(first);
  if (correct === null) diagnostics.push({ field: `${where}.firstHandoff`, reason: "has no hidden or regression outcome" });
  const outcomes = Object.fromEntries(KINDS.map((kind) => [kind, first.status === "submitted" ? outcomeOf(first, kind) : false]));
  const accepted = attempts.find((d) => correctOf(d) === true && outcomeOf(d, "gate") === true);
  return {
    replicate,
    firstHandoff: Object.freeze({ attempt: first.attempt, status: first.status, tree: first.candidate?.tree ?? null,
      patch: first.candidate?.patch ?? null, correct, ...outcomes, usage: usageOf([first]) }),
    acceptedAt: accepted?.attempt ?? null,
    repairs: attempts.length - 1,
    repairUsage: usageOf(attempts.slice(1)),
    usage: usageOf(attempts),
    attempts: attempts.map((d) => ({ attempt: d.attempt, status: d.status, tree: d.candidate?.tree ?? null, patch: d.candidate?.patch ?? null,
      correct: correctOf(d), ...Object.fromEntries(KINDS.map((kind) => [kind, outcomeOf(d, kind)])), reason: d.reason ?? null })),
  };
}
