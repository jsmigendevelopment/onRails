// What the plan covers (#2409), for check-plan.mjs: every approved must-have maps to a step, a pass or an
// owner-approved deferral; each slice names one journey check; the retired words "MVP complete"; and a time-saving
// claim that nothing measures. Only an unmapped must-have is an error. The rest are warnings.
const OUTLINE = (t) => t.header.includes("pass") && t.header.includes("status");
const MUSTS = (t) => t.header.includes("id") && t.header.includes("covered by");
const SLICES = (t) => t.header.includes("slice") && t.header.includes("role");
const DEFERRED = /^deferred\b/i;
const APPROVED = /\bdecision\s+[\w-]*\d/i; // the owner's approval lives in a decision row: "deferred · decision <id>"
const TIME_CLAIM = /\bsaves?\b[^|\n.]{0,40}\b(?:time|hours?|minutes?)\b|\btime[- ]saving\b|\b(?:faster|quicker) than\b/i;
const TIMED = /\btime[sd]?\b|\bhow long\b|\bstopwatch\b|\bminutes?\b|\bbaseline\b/i;

// The step numbers and passes a Covered by cell names: "3, 5", "#4", "step 6", "pass 2".
function refs(cell) {
  const passes = [...cell.matchAll(/\bpass\s*(\d+)/gi)].map((m) => Number(m[1]));
  const steps = cell.replace(/\bpass\s*\d+/gi, " ").replace(/\bsteps?\b/gi, " ").split(/[,;\s]+/).map((s) => s.replace(/^#/, "")).filter(Boolean);
  return { passes, steps };
}

/** Checks the Must-haves table against the steps and the outline. Returns { total, covered, deferred, uncovered } or null. */
export function checkMustHaves(found, { named, blank, steps }, problem, warn) {
  const table = found.find(MUSTS);
  if (!table) {
    warn("plan", "no Must-haves table. Copy every approved must-have from docs/mvp.md, with its ID, and map it to a step, a pass or an owner-approved deferral");
    return null;
  }
  const outline = found.find(OUTLINE);
  const passes = new Set(outline ? outline.rows.map((r) => Number(named(outline, r).pass.match(/\d+/)?.[0])) : []);
  const ids = new Set(steps.map((s) => s.id));
  const result = { total: 0, covered: 0, deferred: [], uncovered: [] };
  for (const row of table.rows.filter((r) => !blank(r))) {
    const c = named(table, row), id = c.id || `line ${row.line}`, cell = c["covered by"];
    result.total++;
    if (DEFERRED.test(cell)) {
      if (APPROVED.test(cell)) { result.deferred.push(id); continue; }
      problem(`must-have ${id} (line ${row.line})`, `is deferred with no owner approval. Cite the decision where the owner approved it: "deferred · decision <id>"`);
    }
    const { passes: p, steps: s } = refs(DEFERRED.test(cell) ? "" : cell);
    const missing = [...s.filter((n) => !ids.has(n)).map((n) => `step ${n}`), ...p.filter((n) => !passes.has(n)).map((n) => `pass ${n}`)];
    if (missing.length) problem(`must-have ${id} (line ${row.line})`, `names ${missing.join(", ")}, which the plan doesn't have`);
    if (s.some((n) => ids.has(n)) || p.some((n) => passes.has(n))) result.covered++;
    else result.uncovered.push(id);
  }
  if (result.uncovered.length) {
    problem("plan", `must-haves with no step, pass or approved deferral: ${result.uncovered.join(", ")}. ${result.covered} of ${result.total} covered`);
  }
  return result;
}

/** Warns for each slice the pass covers that names no journey check, the check that runs across its merged steps. */
export function checkJourneys(found, { named, blank, covered }, warn) {
  const table = found.find(SLICES);
  if (!table) return;
  const column = ["journey check", "journey"].find((h) => table.header.includes(h));
  if (!column) { warn("plan", "the Slices table has no Journey check column. Name one journey check per slice that runs across its merged steps"); return; }
  for (const row of table.rows.filter((r) => !blank(r))) {
    const c = named(table, row);
    if (covered.includes(c.slice) && !c[column]) warn(`slice ${c.slice} (line ${row.line})`, "names no journey check. Name the one check that runs across its merged steps");
  }
}

/** Warns on the retired "MVP complete", and on a time-saving claim when no early step times today's way. */
export function checkWords(lines, steps, warn) {
  lines.forEach((line, n) => {
    if (/\bMVP complete\b/i.test(line)) warn(`line ${n + 1}`, `"MVP complete" is retired. The end of pass 1 is "MVP reached", the end of pass 3 "v1 ready on the test site". Launch is the owner's call`);
  });
  const claim = lines.find((line) => TIME_CLAIM.test(line));
  if (claim && !steps.slice(0, 2).some((s) => TIMED.test(`${s.name} ${s.tryIt}`))) {
    warn("plan", "the plan says it saves the owner time, but no early step times how the owner does it today. Make the first step after the skeleton time the current way, so the saving can be shown");
  }
}
