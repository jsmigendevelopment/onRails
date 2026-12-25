#!/usr/bin/env node
// Checks that the current pass in docs/pyramid.md is cut into thin steps (the pyramid guide, .agents/docs/pyramid/README.md).
// It reads every steps table outside a comment and fails a plan that is empty, is cut by layer, has a step nobody
// can try, has steps that are too big or 1,000 changed lines or more, or waits in a loop or on a later pass. It also
// fails an unmapped must-have, and a gate record or debt list that blurs merged, tried and accepted (#2409).
// It imports the issues skill's size reader, so a step's Lines cell and its issue's Size line agree (#376).
// Usage:  node check-plan.mjs [docs/pyramid.md]      errors fail (exit 1)
//         node check-plan.mjs <file> --json          the numbers and the problems as JSON
//         node check-plan.mjs <file> --per-slice 3   warn below more steps per slice (default 2)
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { LIMIT, checkSizes, readSize, sizeWarnings } from "../../issues/scripts/check-issue-size.mjs";
import { checkJourneys, checkMustHaves, checkWords } from "./plan-coverage.mjs";
import { dirname, join } from "node:path";
import { shapeErrors, actionError, conceptWarnings } from "./plan-shape.mjs";
import { checkGate } from "./plan-gate.mjs";
import { checkGraph } from "./plan-graph.mjs";

export const COLUMNS = ["#", "step", "slice", "try it", "size", "after"]; // and "lines", checked on its own
const ASKED = [...COLUMNS.slice(0, 5), "lines", "after"]; // what a plan with no steps table is asked for, Lines after Size
export const THIN = 4; // a step this size or under needs no reason
export const HARD_CAP = 7; // above this the issues skill splits it anyway
export const BIG_SHARE = 1 / 3; // at most this share of steps may be above THIN
export const PER_SLICE = 2; // fewer steps than this per slice may list slices, not steps: a warning, as one step can be right

// Step names. Precision beats recall: an error must never block a real user step, so only a clear
// layer name is an error. A fuzzy one is a warning, which the agent reads and fixes if it agrees.
// A word before a suffix that is not a noun: "Join a server", "Add services", "Create a table" pass.
const NOT_NOUN = String.raw`(?!(?:a|an|the|my|your|our|their|his|her|its|this|that|these|those|new|of|to|for|with|in|on|from|add|create|build|make|edit|delete|remove|pick|choose|book|view|see|open|show|list|join|plan|export|import|share|rename|save|paste|find|search|manage|browse|start|run|use)\b)`;
const ends = (suffix) => new RegExp(String.raw`\b${NOT_NOUN}[a-z][\w-]*?[- ]?(?:${suffix})$`, "i");
const NAME_ERRORS = [
  // The whole name is layer words, with at least one clear one: "Set up the database", "Backend setup".
  (n) => LAYER_ONLY.test(n) && STRONG.test(n),
  // A clear layer word anywhere: "APIs for notes", "Front-End list", "UI-only list", "Booking servicelayer".
  (n) => /\b(?:apis?(?!\s+(?:keys?|tokens?)\b)|graphql|back[- ]?ends?|front[- ]?ends?|orm|crud|ui[- ]only|server[- ]side|client[- ]side|data[- ]?models?)\b|(?:service|data|model|api|ui|domain|business|persistence|presentation|repository|db)[- ]?layers?\b/i.test(n),
  // A noun, then a layer: "Bookings table", "Booking models", "the booking schema", "Booking UI", "Booking server".
  (n) => ends(String.raw`tables?|models|schemas?|apis?|back[- ]?ends?|front[- ]?ends?|servers?|ui|db|databases?|endpoints?|migrations?|sql`).test(n),
];
const NAME_WARNINGS = [
  // Only layer words, but none of them clear: "Create the tables", "Wire up the services".
  (n) => LAYER_ONLY.test(n) && !/^add\b/i.test(n),
  // A noun, then a word that is often a layer: "Booking store", "Booking hooks", "List repository".
  (n) => ends(String.raw`repos?|repositor(?:y|ies)|persistence|storage|middleware|controllers?|handlers?|webhooks?|store|quer(?:y|ies)|dtos?|types|hooks|screens|services|routes|components|layers?`).test(n),
];
const LAYER_ONLY = /^(?:(?:set ?up|create|build|implement|add|design|write|define|wire(?: up)?|scaffold)\s+)?(?:(?:the|all|our|every)\s+)*(?:(?:database|db|schema|migrations?|data|models?|tables|entities|api|rest|graphql|endpoints?|routes?|backend|back end|server|services?|repositor(?:y|ies)|frontend|front end|ui|user interface|components?|layers?|setup|scaffolding|and|&|,)\s*)+$/i;
const STRONG = /\b(?:database|db|schema|migrations?|api|rest|graphql|endpoints?|backend|back end|frontend|front end|ui|user interface|repositor(?:y|ies)|entities|layers?|scaffolding)\b/i;
// A step name with "and" in it is often two steps: "Add and delete an item".
const TWO_THINGS = /\s(?:and|&)\s/i;
// Try lines. An error is a developer's check: a status code, a test run, a query, an HTTP call, a
// dev tool. Never the bare words "log" or "console": "Open the console page" is a real step.
const TRY_ERRORS = /\b(?:nothing (?:to see|visible|yet)|not visible|no visible|tests? pass(?:es)?|unit tests?|ci (?:is |runs? )?green|migrations?\b|curl|postman|httpie|wget|psql|sql|npm|pnpm|yarn|npx|dev ?tools|network (?:panel|tab)|run (?:a |an |the )?(?:sql )?quer(?:y|ies)|in the database|schema exists|table exists|compiles|builds? clean|(?:returns?|see|sees|get|gets|answers?|responds? with)\s+(?:a |an )?[1-5]\d\d\b|(?:call|hit|ping|query)\s+(?:the |an? |every |each |our )?(?:[\w/.-]+\s+)?(?:endpoints?|apis?|backend)\b)|\b(?:GET|POST|PUT|PATCH|DELETE)\s+(?:(?:a |the )?request\s+)?(?:to\s+)?\/|\/api\//i;
const TRY_WARNINGS = /\b(?:sentry|drizzle studio|wrangler|d1|json|(?:check|read|tail|watch|grep) the (?:\w+ )?logs\b(?!\s+page))/i;
// The Size cell: a number, then for a big step the reason it can't be cut: "5 · the first table and its screen".
const SIZE = /^\s*(\d+)\s*(?:[·•\-–—:,(]+\s*(.*?)\)?\s*)?$/;

const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const isRow = (line) => line.trim().startsWith("|");
const key = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "");
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const closes = (fence, line) => new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`).test(line);

// The lines as a reader sees them: a fenced code block or an HTML comment is blanked out, line by line, so line
// numbers still match. A comment spans lines, or runs to the end of the file, only when "<!--" starts a line (up to
// 3 spaces in), as an HTML block does on the rendered page. Elsewhere, as in a cell, only one closed on its line hides (#405).
function visibleLines(text) {
  let fence = null, comment = false;
  return text.split(/\r?\n/).map((line) => {
    if (fence) { if (closes(fence, line)) fence = null; return ""; }
    if (comment) { comment = !line.includes("-->"); return ""; }
    const open = line.match(FENCE);
    if (open) { fence = open[1]; return ""; }
    if (/^ {0,3}<!--/.test(line)) { comment = !line.includes("-->", line.indexOf("<!--") + 4); return ""; }
    return line.replace(/<!--.*?-->/g, "");
  });
}

/** Every Markdown table outside a comment or a code fence, as { line, header: [lowercase names], rows: [{ line, cells }] }. */
export function tables(text) {
  const lines = visibleLines(text);
  const out = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (!isRow(lines[i]) || !/^\|?\s*:?-{3,}/.test(lines[i + 1].trim())) continue;
    const table = { line: i + 1, header: cells(lines[i]).map((c) => c.toLowerCase().replaceAll("*", "")), rows: [] };
    for (i += 2; i < lines.length && isRow(lines[i]); i++) table.rows.push({ line: i + 1, cells: cells(lines[i]) });
    out.push(table);
  }
  return out;
}

const blank = (row) => row.cells.every((c) => !c);
const named = (table, row) => Object.fromEntries(table.header.map((name, n) => [name, row.cells[n] ?? ""]));
const stepTables = (text) => tables(text).filter((t) => COLUMNS.every((c) => t.header.includes(c)));

/** The steps of the current pass from every steps table, in order, or null when the file has none. */
export function readSteps(text) {
  const found = stepTables(text);
  return found.length ? found.flatMap(stepsOf) : null;
}

function stepsOf(table) {
  return table.rows.filter((r) => !blank(r)).map((r) => {
    const c = named(table, r);
    const size = c.size.match(SIZE);
    const list = (cell) => (cell ?? "").split(/[,;]/).map((s) => s.trim()).filter(Boolean);
    return {
      line: r.line, id: c["#"], name: c.step, kind: c.kind, slice: c.slice, tryIt: c["try it"],
      size: size ? Number(size[1]) : null, reason: size?.[2] ?? "", lines: c.lines ?? null,
      after: c.after.replace(/\bpass\s*\d+/gi, " ").split(/[,\s]+/).map((s) => s.replace(/^#/, "")).filter(Boolean),
      afterPasses: [...c.after.matchAll(/\bpass\s*(\d+)/gi)].map((m) => Number(m[1])),
      needs: list(c.needs), makes: list(c.makes),
    };
  });
}

/** The slices the plan lists (the table with Slice and Role columns), by name. */
export function readSlices(text) {
  const table = tables(text).find((t) => t.header.includes("slice") && t.header.includes("role"));
  if (!table) return [];
  return table.rows.filter((r) => !blank(r)).map((r) => named(table, r).slice).filter(Boolean);
}

/** Every pass marked building in the outline, as its number, in row order (#3209). */
export function buildingPasses(text) {
  const table = tables(text).find((t) => t.header.includes("pass") && t.header.includes("status"));
  if (!table) return [];
  return table.rows.filter((r) => /\bbuilding\b/i.test(named(table, r).status))
    .map((r) => named(table, r).pass.match(/\d+/)).filter(Boolean).map((n) => Number(n[0]));
}

/** The pass marked building in the outline, as its number, or null. checkPlan fails a plan with two. */
export function buildingPass(text) {
  return buildingPasses(text)[0] ?? null;
}

/**
 * The slices a pass covers, from its Slices cell in the outline: "all" or "every" means every
 * slice, "core" the core slices, "supports" the support slices, and any slice named by name.
 * "key supports" names none on its own: the cell must name them.
 */
const mentions = (text, name) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text);

export function passSlices(text, pass) {
  const outline = tables(text).find((t) => t.header.includes("pass") && t.header.includes("status"));
  const sliceTable = tables(text).find((t) => t.header.includes("slice") && t.header.includes("role"));
  const row = outline?.rows.find((r) => Number(named(outline, r).pass.match(/\d+/)?.[0]) === pass);
  if (!row || !sliceTable) return [];
  const cell = named(outline, row).slices ?? "";
  const all = pass === 1 || /\b(?:all|every)\b/i.test(cell);
  const core = /\bcore\b/i.test(cell);
  const supports = /\bsupports?\b/i.test(cell) && !/\bkey supports?\b/i.test(cell);
  return sliceTable.rows.filter((r) => !blank(r)).map((r) => named(sliceTable, r))
    .filter((c) => c.slice && (all || (core && /\bcore\b/i.test(c.role)) || (supports && /\bsupport\b/i.test(c.role)) || mentions(cell, c.slice)))
    .map((c) => c.slice);
}

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

// The longest chain of steps that must be built one after another.
function longestChain(steps) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const depth = new Map();
  const walk = (s, seen = new Set()) => {
    if (depth.has(s.id)) return depth.get(s.id);
    if (seen.has(s.id)) return 0; // a loop is reported as its own problem
    seen.add(s.id);
    const d = 1 + Math.max(0, ...s.after.map((id) => (byId.has(id) ? walk(byId.get(id), seen) : 0)));
    depth.set(s.id, d);
    return d;
  };
  return Math.max(0, ...steps.map((s) => walk(s)));
}

// The Lines cell is the issue's Size value (#375): "about 300 lines", or "exception: <reason>". The issues
// skill's reader judges it, so a cell it can't read fails here as it would on the issue.
function linesProblem(cell) {
  const value = cell.trim(); // tables() has already blanked out each comment closed in the cell
  if (!value) return `has no line estimate. In the Lines column, write the changed lines its pull request will have, not counting generated files, lockfiles and test fixtures: "about 300 lines"`;
  const body = `Size: ${value}`;
  const [gap] = checkSizes([{ number: 0, title: "step", body }]);
  if (!gap) return null;
  const size = readSize(body);
  if (size.split && size.exception === null) return `"${value}" splits an issue. A step isn't an issue yet: cut it into two or more steps in this table`;
  if (size.estimate >= LIMIT && !size.unreadable && size.second === undefined && size.exception === null) {
    const hint = size.limit ? ". Write your estimate, not the limit" : "";
    return `the line estimate is ${size.estimate.toLocaleString("en-US")} lines, ${LIMIT.toLocaleString("en-US")} or more. Cut it again before the issues are written. Only a change that can't be split, like a mechanical rename, writes "exception: <reason>"${hint}`;
  }
  return `the Lines cell fails the issue's Size check: ${gap.replace(/^#0 step: /, "")}`;
}

// The issues skill's warning for a step over its planning target, read from the same cell.
function linesWarning(cell) {
  const [gap] = sizeWarnings([{ number: 0, title: "step", body: `Size: ${cell.trim()}` }]);
  return gap?.replace(/^#0 step: /, "") ?? null;
}

function checkStep(step, seen, position, problem, warn) {
  const where = `step ${step.id || "?"} (line ${step.line})`;
  if (!step.id) problem(where, "has no number in the # column");
  else if (seen.has(step.id)) problem(where, `the number ${step.id} is used twice`);
  if (!step.name) problem(where, "has no name");
  else if (NAME_ERRORS.some((t) => t(step.name))) problem(where, `"${step.name}" is a layer, not a step. Cut through every layer instead: one thing a person can do, from the screen to the data`);
  else if (NAME_WARNINGS.some((t) => t(step.name))) warn(where, `"${step.name}" may be a layer. If it is, cut through every layer instead`);
  if (!step.slice) problem(where, "names no slice");
  const words = step.tryIt.split(/\s+/).filter(Boolean).length;
  if (TRY_WARNINGS.test(step.tryIt) && !TRY_ERRORS.test(step.tryIt)) warn(where, `the try line may be a developer's check ("${step.tryIt}"). If it is, say what the person does on the test site`);
  if (TRY_ERRORS.test(step.tryIt)) problem(where, `the try line is a developer's check ("${step.tryIt}"). Say what the person does on the test site and what they see`);
  else if (words < 4) problem(where, "has no try line. Say what the person does on the test site and what they see. No try line, no step");
  if (step.size === null || step.size < 1 || step.size > 10) problem(where, "Size must be a number from 1 to 10");
  else if (step.size > HARD_CAP) problem(where, `size ${step.size} is above ${HARD_CAP}: split it`);
  else if (step.size > THIN && !step.reason) problem(where, `size ${step.size} is above ${THIN} with no reason. Cut it thinner, or write why it can't be cut: "${step.size} · <reason>"`);
  const lines = step.lines === null ? null : linesProblem(step.lines);
  if (lines) problem(where, lines);
  const over = step.lines === null ? null : linesWarning(step.lines);
  if (over) warn(where, over);
  for (const id of step.after) {
    if (id === step.id) problem(where, "comes after itself");
    else if (!position.has(id)) problem(where, `comes after step ${id}, which isn't in the table`);
    else if (position.get(id) > position.get(step.id)) problem(where, `comes after step ${id}, which is listed later. List steps in build order`);
  }
}

// Each steps table is read on its own: a second one, or a column twice, must not hide a step from the checks (#405).
function checkTable(table, many, problem) {
  const which = `the steps table${many ? ` at line ${table.line}` : ""}`;
  for (const name of ASKED) {
    const label = name === "#" ? "#" : name[0].toUpperCase() + name.slice(1);
    if (table.header.filter((h) => h === name).length > 1) problem("plan", `${which} has more than one ${label} column. Keep one: only the last is read`);
  }
  if (!table.header.includes("lines") && table.rows.some((r) => !blank(r))) problem("plan", `${which} has no Lines column. Add one after Size, and give each step the changed lines its pull request will have: "about 300 lines", under ${LIMIT.toLocaleString("en-US")}, or "exception: <reason>"`);
}

/** Checks a pyramid plan's steps. Returns { errors, warnings, stats }; each problem is "where: message". */
export function checkPlan(text, { perSlice = PER_SLICE, sourceGoals = [] } = {}) {
  const errors = [], warnings = [];
  const problem = (where, msg) => errors.push(`${where}: ${msg}`);
  const warn = (where, msg) => warnings.push(`${where}: ${msg}`);
  const found = stepTables(text);
  if (!found.length) {
    problem("plan", `no steps table. The current pass needs one with the columns: ${ASKED.join(" | ")}`);
    return { errors, warnings, stats: null };
  }
  for (const table of found) checkTable(table, found.length > 1, problem);
  const steps = found.flatMap(stepsOf);
  const slices = readSlices(text);
  if (!slices.length) problem("plan", "no slices. List the slices in the Slices table, with a Slice and a Role column");
  if (!steps.length) problem("plan", "the current pass has no steps. Cut it into the smallest things a person can try");
  const position = new Map(steps.map((s, n) => [s.id, n]));
  const seen = new Set();
  for (const step of steps) { checkStep(step, seen, position, problem, warn); seen.add(step.id); }

  // Slice 0 is the skeleton: it is set-up, so it doesn't count as a slice to cut, or toward the big share.
  const sliceOf = (s) => key(s.slice);
  const featureSteps = steps.filter((s) => !/^slice0$|^skeleton$/.test(sliceOf(s)));
  for (const step of featureSteps) {
    if (step.name && TWO_THINGS.test(step.name)) warnings.push(`step ${step.id || "?"} (line ${step.line}): "${step.name}" has an "and" in its name. That is often two steps: cut it in two`);
  }
  const stepSlices = new Set(featureSteps.map(sliceOf).filter(Boolean));
  const sizes = steps.map((s) => s.size).filter((n) => n !== null);
  const big = featureSteps.filter((s) => s.size !== null && s.size > THIN);
  if (stepSlices.size && featureSteps.length < perSlice * stepSlices.size) {
    warn("plan", `${featureSteps.length} steps for ${stepSlices.size} slices. That may list slices, not steps: aim for ${perSlice} or more per slice (${perSlice * stepSlices.size} here). Cut each slice into the smallest things a person can try, unless one step really is the whole slice`);
  }
  if (featureSteps.length >= 3 && big.length > Math.floor(featureSteps.length * BIG_SHARE)) {
    problem("plan", `${big.length} of ${featureSteps.length} steps after slice 0 are above size ${THIN}. At most one in three may be: cut the big ones thinner`);
  }
  // One active pass: a second building row would pass silently with the first one winning (#3209).
  const active = buildingPasses(text);
  if (active.length > 1) problem("plan", `passes ${active.slice(0, -1).join(", ")} and ${active.at(-1)} are marked building. Only one pass is active at a time: mark the others outline or done`);
  const pass = active[0] ?? null;
  const covered = passSlices(text, pass);
  for (const name of covered) {
    if (!stepSlices.has(key(name))) problem("plan", `pass ${pass} has no step for the slice "${name}". Every slice the pass covers needs at least one step`);
  }
  const all = tables(text), helpers = { named, blank, steps, covered };
  const proofs = new Set(steps.filter((s) => s.kind?.toLowerCase() === "proof-only").map((s) => s.id));
  for (const step of steps) {
    for (const id of step.after) {
      if (proofs.has(id)) problem(`step ${step.id}`, `waits on proof-only step ${id}. Put only code prerequisites in After.`);
    }
  }
  checkGraph(steps, pass, problem, warn);
  const mustHaves = checkMustHaves(all, helpers, problem, warn);
  // checkMustHaves resolves step/pass references and approved deferrals. Compare against
  // the original list too, so removing a goal from both tables cannot hide a gap.
  const rows = (a, b) => all.filter(t => t.header.includes(a) && t.header.includes(b))
    .flatMap(t => t.rows.filter(r => !blank(r)).map(r => named(t, r)));
  const mapped = rows("id", "covered by").map(r => r.id);
  for (const id of sourceGoals) if (!mapped.includes(id)) problem("plan", "missing MVP goal " + id);
  for (const slice of slices) if (actionError(slice)) problem("slice " + slice, "name an end-to-end action");
  const milestones = rows("pass", "status").map(row => ({
    stage: row.stage, order: Number(row.pass.match(/\d+/)?.[0]), title: row.milestone, outcome: row.outcome,
    slices: /\bbuilding\b/i.test(row.status) ? featureSteps : [row["first issue"]].filter(Boolean),
  }));
  if (slices.length) {
    for (const error of shapeErrors({ milestones, goals: mapped }, { mappedByTable: true })) problem("plan", error);
  }
  checkJourneys(all, helpers, warn);
  checkWords(visibleLines(text), steps, warn);
  checkGate(all, helpers, problem, warn);
  const stats = {
    steps: steps.length, slices: stepSlices.size,
    perSlice: stepSlices.size ? Math.round((featureSteps.length / stepSlices.size) * 10) / 10 : null,
    medianSize: median(sizes), maxSize: sizes.length ? Math.max(...sizes) : null, aboveThin: big.length,
    longestChain: longestChain(steps), canStartNow: steps.filter((s) => !s.after.length).length, mustHaves,
  };
  if (stats.longestChain > 1 && stats.longestChain === steps.length && steps.length > 3) {
    warnings.push("plan: every step waits for the one before it, so only one builder can work at a time. Check which steps really depend on each other");
  }
  const notes = visibleLines(text).join("\n");
  const skippedStages = Object.fromEntries([...notes.matchAll(/^skip stage ([1-7]):[ \t]*(.+)$/gim)].map(m => [m[1],m[2]]));
  const evidence = Object.fromEntries([...notes.matchAll(/^evidence ([a-z-]+):[ \t]*(.+)$/gim)].map(m => [m[1],m[2]]));
  const returnToCTO = conceptWarnings({milestones, goals:mapped, notes, skippedStages, evidence}, {mappedByTable:true});
  return { errors, warnings, stats, returnToCTO };
}

function main(argv) {
  const args = argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const perSlice = Number(opt("--per-slice") ?? PER_SLICE);
  const json = args.includes("--json");
  const file = args.find((a) => !a.startsWith("--")) ?? "docs/pyramid.md";
  if (!Number.isFinite(perSlice) || perSlice < 1) { console.error("--per-slice needs a number, 1 or more"); return 2; }
  if (!existsSync(file)) { console.error(`No plan at ${file}. Usage: node check-plan.mjs [docs/pyramid.md] [--per-slice N] [--json]`); return 2; }
  const mvp = join(dirname(file), "mvp.md");
  const goals = existsSync(mvp) ? visibleLines(readFileSync(mvp, "utf8")).join("\n")
    .split(/^##\s+Done when\s*$/im)[1]?.split(/^##\s/m)[0] ?? "" : "";
  const sourceGoals = [...goals.matchAll(/^\s*[-*]\s+([\w.-]+):\s*\S/gm)].map(m => m[1]);
  const r = checkPlan(readFileSync(file, "utf8"), { perSlice, sourceGoals });
  r.warnings.push(...(r.returnToCTO ?? []));
  if (json) { console.log(JSON.stringify(r, null, 2)); return r.errors.length ? 1 : 0; }
  for (const e of r.errors) console.error(`error: ${e}`);
  for (const w of r.warnings) console.log(`warn:  ${w}`);
  const s = r.stats;
  const m = s?.mustHaves;
  if (m) console.log(`must-haves: ${m.covered} of ${m.total} covered${m.deferred.length ? `, scope removed: ${m.deferred.join(", ")} (deferred)` : ""}${m.uncovered.length ? `, uncovered: ${m.uncovered.join(", ")}` : ""}`);
  if (s) console.log(`plan: ${s.steps} steps, ${s.slices} slices (${s.perSlice ?? "-"} per slice), median size ${s.medianSize ?? "-"}, biggest ${s.maxSize ?? "-"}, ${s.canStartNow} can start now, longest chain ${s.longestChain}`);
  console.log(`plan: ${r.errors.length} errors, ${r.warnings.length} warnings`);
  return r.errors.length ? 1 : 0;
}

/** True when node started this file, also through a symlinked file or folder: import.meta.url is the real path, so
 * argv[1] is resolved to its real path too (#506, as in pr-size.mjs, #439). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv);
