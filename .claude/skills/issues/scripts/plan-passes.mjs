#!/usr/bin/env node
// Checks a CTO plan between its passes (#3230, `references/planning-passes.md`). The model writes each pass into one
// plan JSON file; this script checks every pass up to the one named, so the model only plans and code does the rest:
//   node plan-passes.mjs --pass <1-5> <plan.json>
// 1 what: tasks with unique ids, a title, a what and acceptance checks, duplicating nothing in pass 0's context.
// 2 dependencies: blockedBy names a task or a context ref; no cycles; a task with no links at all is a warning.
// 3 files: each task names its files; tasks that share a file are put in one lane (serialised in dependency order),
//   the rest run as parallel lanes; a file shared with in-flight, queued or planned work needs that ref in blockedBy.
// 4 milestones and priority: milestone 1 exists, no task waits on a later milestone, p0-p2, size and complexity bounds.
// 5 review: every finding names the pass that owns it; the plan loops back to the earliest one.
// Prints a JSON report ({ ok, errors, warnings, lanes, serialize, loopBack }) on stdout.
// Exit 0: the plan passes. 1: errors (listed in the report). 2: usage, or the file can't be read as JSON.
import { shapeErrors, conceptWarnings } from "../../pyramid/scripts/plan-shape.mjs";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HOT_SPOTS } from "../../coordinate/scripts/overlap.mjs";
import { LIMIT, PLAN_TARGET } from "./check-issue-size.mjs";

const PRIORITIES = new Set(["p0", "p1", "p2"]);
const OPEN_WORK = new Set(["planned", "in-flight", "queued"]);
const MAX_COMPLEXITY = 7; // the issues skill splits above 7
const list = (value) => (Array.isArray(value) ? value : []);
const words = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const hot = (path) => HOT_SPOTS.some(([pattern]) => pattern.test(path));
const tidy = (path) => String(path).replace(/^\.\//, "").replace(/\/+$/, "");
// Two paths collide when they are the same file, or one is a folder holding the other.
const collide = (a, b) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

/** Pass 1: every task has an id, title, what and checks, and repeats no other task or pass-0 item. */
export function checkWhat(plan, errors) {
  const tasks = list(plan.tasks);
  if (!tasks.length) errors.push("pass 1: the plan has no tasks");
  const seen = new Map();
  for (const item of list(plan.context?.existing)) seen.set(words(item.title), `${item.ref} (${item.state ?? "live"})`);
  const ids = new Set();
  for (const [i, task] of tasks.entries()) {
    const id = task?.id;
    if (!id || typeof id !== "string") { errors.push(`pass 1: task ${i + 1} has no id`); continue; }
    if (ids.has(id)) errors.push(`pass 1: ${id} is used twice`);
    ids.add(id);
    if (!words(task.title)) errors.push(`pass 1: ${id} has no title`);
    if (!words(task.what)) errors.push(`pass 1: ${id} has no what`);
    if (!list(task.checks).some((c) => words(c))) errors.push(`pass 1: ${id} has no acceptance checks`);
    const key = words(task.title);
    if (key && seen.has(key)) errors.push(`pass 1: ${id} duplicates ${seen.get(key)}`);
    else if (key) seen.set(key, id);
  }
  return ids;
}

/** Pass 2: links name real tasks or context refs, and form no cycle. Returns the tasks in dependency order. */
export function checkDependencies(plan, ids, errors, warnings) {
  const refs = new Set(list(plan.context?.existing).map((item) => item.ref));
  const proofs = new Set(list(plan.context?.existing).filter((item) => item.kind === "proof-only").map((item) => item.ref));
  for (const task of list(plan.tasks)) if (task?.kind === "proof-only") proofs.add(task.id);
  const after = new Map();
  for (const task of list(plan.tasks)) {
    if (!ids.has(task?.id)) continue;
    const deps = list(task.blockedBy);
    for (const dep of deps) {
      if (!ids.has(dep) && !refs.has(dep)) errors.push(`pass 2: ${task.id} is blocked by unknown ${dep}`);
      if (proofs.has(dep)) errors.push(`pass 2: ${task.id} waits on proof-only ${dep}. List the code it needs instead.`);
    }
    after.set(task.id, deps.filter((dep) => ids.has(dep)));
  }
  const linked = new Set([...after].flatMap(([id, deps]) => (deps.length ? [id, ...deps] : [])));
  for (const task of list(plan.tasks)) {
    if (ids.size > 1 && after.has(task.id) && !linked.has(task.id) && !list(task.blockedBy).length) {
      warnings.push(`pass 2: ${task.id} is an orphan (no blocks or blocked-by): confirm it stands alone`);
    }
  }
  const order = [];
  const state = new Map(); // 1 visiting, 2 done
  const visit = (id, path) => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) { errors.push(`pass 2: cycle ${[...path.slice(path.indexOf(id)), id].join(" -> ")}`); return; }
    state.set(id, 1);
    for (const dep of after.get(id) ?? []) visit(dep, [...path, id]);
    state.set(id, 2);
    order.push(id);
  };
  for (const id of after.keys()) visit(id, []);
  return { order, after };
}

/** Every task this one waits on, directly or through others. */
function reaches(after, from) {
  const out = new Set();
  const walk = (id) => { for (const dep of after.get(id) ?? []) if (!out.has(dep)) { out.add(dep); walk(dep); } };
  walk(from);
  return out;
}

/** Pass 3: files per task, the lanes they make, and clashes with open work from pass 0. */
export function checkFiles(plan, { order, after }, errors) {
  const files = new Map();
  for (const task of list(plan.tasks)) {
    if (!after.has(task.id)) continue;
    if (task.kind === "proof-only") continue; // Observations never reserve a build lane.
    const own = list(task.files).map(tidy).filter(Boolean);
    if (!own.length) errors.push(`pass 3: ${task.id} names no files`);
    files.set(task.id, own.filter((path) => !hot(path)));
  }
  const shared = (a, b) => files.get(a).filter((pa) => files.get(b).some((pb) => collide(pa, pb)));
  const lane = new Map([...files.keys()].map((id) => [id, id]));
  const root = (id) => (lane.get(id) === id ? id : root(lane.get(id)));
  const serialize = [];
  const ids = order.filter((id) => files.has(id));
  for (const [i, a] of ids.entries()) {
    for (const b of ids.slice(i + 1)) {
      if (!shared(a, b).length) continue;
      lane.set(root(b), root(a));
      if (!reaches(after, b).has(a) && !reaches(after, a).has(b)) serialize.push({ first: a, then: b, files: shared(a, b) });
    }
  }
  const lanes = new Map();
  for (const id of ids) lanes.set(root(id), [...(lanes.get(root(id)) ?? []), id]);
  for (const task of list(plan.tasks)) {
    for (const item of list(plan.context?.existing)) {
      if (item.kind === "proof-only" || !files.has(task.id) || !OPEN_WORK.has(item.state) || list(task.blockedBy).includes(item.ref)) continue;
      const clash = files.get(task.id).filter((p) => list(item.files).map(tidy).some((q) => collide(p, q)));
      if (clash.length) errors.push(`pass 3: ${task.id} touches ${clash.join(", ")}, which ${item.state} ${item.ref} also changes: add ${item.ref} to blockedBy`);
    }
  }
  return { lanes: [...lanes.values()], serialize };
}

/** Pass 4: milestones, priority, size and complexity. */
export function checkMilestones(plan, ids, errors, warnings) {
  for (const message of shapeErrors(plan)) errors.push("pass 4: " + message);
  const milestone = new Map();
  for (const task of list(plan.tasks)) {
    if (!ids.has(task?.id)) continue;
    const { id } = task;
    if (!Number.isInteger(task.milestone) || task.milestone < 1) errors.push(`pass 4: ${id} has no milestone (a whole number from 1)`);
    else milestone.set(id, task.milestone);
    if (!PRIORITIES.has(task.priority)) errors.push(`pass 4: ${id} priority must be p0, p1 or p2`);
    if (!Number.isFinite(task.size) || task.size < 0 || (task.size === 0 && task.kind !== "proof-only")) errors.push(`pass 4: ${id} has no size (changed lines)`);
    else if (task.size >= LIMIT) errors.push(`pass 4: ${id} is oversized (${task.size} lines, split at ${LIMIT})`);
    else if (task.size > PLAN_TARGET) warnings.push(`pass 4: ${id} plans ${task.size} lines, over ${PLAN_TARGET}`);
    if (!Number.isInteger(task.complexity) || task.complexity < 1 || task.complexity > 10) errors.push(`pass 4: ${id} complexity must be 1-10`);
    else if (task.complexity > MAX_COMPLEXITY) errors.push(`pass 4: ${id} complexity ${task.complexity} is over ${MAX_COMPLEXITY}: split it`);
  }
  if (milestone.size && ![...milestone.values()].includes(1)) errors.push("pass 4: no task is in milestone 1 (the thinnest end-to-end path)");
  for (const task of list(plan.tasks)) {
    for (const dep of list(task?.blockedBy)) {
      if (milestone.get(dep) > milestone.get(task.id)) errors.push(`pass 4: ${task.id} (milestone ${milestone.get(task.id)}) waits on ${dep} (milestone ${milestone.get(dep)})`);
    }
  }
}

/** Pass 5: review findings, each sent back to the pass that owns it. Returns the earliest pass to rerun, or null. */
export function checkReview(plan, errors) {
  let loopBack = null;
  for (const [i, finding] of list(plan.review).entries()) {
    const pass = finding?.pass;
    if (!Number.isInteger(pass) || pass < 1 || pass > 4) { errors.push(`pass 5: finding ${i + 1} names no pass from 1 to 4`); continue; }
    errors.push(`pass 5: finding for pass ${pass}${finding.task ? ` (${finding.task})` : ""}: ${finding.note ?? "no note"}`);
    loopBack = loopBack === null ? pass : Math.min(loopBack, pass);
  }
  return loopBack;
}

/** Checks every pass up to `pass` and returns the report. */
export function checkPlan(plan, pass) {
  const errors = [];
  const warnings = [];
  const report = { ok: false, pass, errors, warnings, lanes: null, serialize: null, loopBack: null };
  const ids = checkWhat(plan, errors);
  if (pass >= 2) {
    const graph = checkDependencies(plan, ids, errors, warnings);
    if (pass >= 3) Object.assign(report, checkFiles(plan, graph, errors));
  }
  if (pass >= 4) checkMilestones(plan, ids, errors, warnings);
  if (pass >= 5) report.loopBack = checkReview(plan, errors);
  if (pass >= 4) report.returnToCTO = conceptWarnings(plan);
  report.ok = errors.length === 0;
  return report;
}

function main(argv) {
  const at = argv.indexOf("--pass");
  const pass = Number(argv[at + 1]);
  const file = argv.filter((_, i) => i !== at && i !== at + 1)[0];
  if (at < 0 || !Number.isInteger(pass) || pass < 1 || pass > 5 || !file) {
    process.stderr.write("Usage: node plan-passes.mjs --pass <1-5> <plan.json>\n");
    return 2;
  }
  let plan;
  try {
    plan = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    process.stderr.write(`Couldn't read ${file} as JSON: ${error.message}\n`);
    return 2;
  }
  const report = checkPlan(plan ?? {}, pass);
  report.warnings.push(...(report.returnToCTO ?? []));
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return report.ok ? 0 : 1;
}

/** True when node started this file, also through a symlink (as in overlap.mjs, #506). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
