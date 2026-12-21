#!/usr/bin/env node
// Checks the evidence for keeping, sharing or replacing a library or helper before anyone recommends a change
// (#3634 slice 3). Pure and offline: it reads one comparison JSON file and installs, fetches or edits nothing.
// The comparison's fields and the rules behind each result are in
// .agents/skills/dependencies/references/replacement-evidence.md.
// Usage:  node audit-options.mjs <comparison.json>   prints the result as JSON; exit 1 when withheld, 2 on bad input
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Passes a replacement must pay for itself over (#3634: "positive value over two passes"). */
export const PASSES = 2;
/** Fixture kinds every parity table needs; a round-trip fixture, when present, must match too. */
export const REQUIRED_PARITY = ["happy", "error", "boundary"];
/** Evidence the result reports as unknown when absent, without blocking a keep or trial. */
const RECORDED = ["adapter", "maintenance", "exposure", "size", "workload"];

const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const filled = (x) => (Array.isArray(x) ? x.length > 0 : typeof x === "string" ? x.trim() !== "" : x != null);

/** The evidence a comparison lacks, as field paths; plus the unknowns it states and the parity fixtures that differ. */
function audit(c) {
  const missing = [], unknowns = [], mismatches = [];
  if (!filled(c.current)) missing.push("current");
  if (!filled(c.search?.priorUse)) missing.push("search.priorUse");
  if (!filled(c.search?.alternatives)) missing.push("search.alternatives");
  if (!filled(c.search?.peers)) unknowns.push("search.peers: not recorded");

  const parity = Array.isArray(c.parity) ? c.parity : [];
  if (!parity.length) missing.push("parity");
  for (const f of parity) {
    if (f.match === false) mismatches.push(f.name);
    else if (f.match !== true) unknowns.push(`parity: ${f.name}`);
  }
  const proved = new Set(parity.filter((f) => typeof f.match === "boolean").map((f) => f.kind));
  if (parity.length) missing.push(...REQUIRED_PARITY.filter((k) => !proved.has(k)).map((k) => `parity.${k}`));

  if (!c.support || !filled(c.support.path)) missing.push("support");
  else if (typeof c.support.adequate !== "boolean") unknowns.push("support.adequate");
  if (!c.licence || !filled(c.licence.id)) missing.push("licence");
  else if (typeof c.licence.compatible !== "boolean") unknowns.push("licence.compatible");
  if (!c.gain || !("perPass" in c.gain)) missing.push("gain");
  if (!isNum(c.cost?.migration) || !isNum(c.cost?.upkeepPerPass)) missing.push("cost");
  if (!filled(c.rollback?.plan) || !isNum(c.rollback?.cost)) missing.push("rollback");
  for (const field of RECORDED) if (!filled(c[field])) unknowns.push(`${field}: not recorded`);

  if (c.proposal === "share") {
    const consumers = Array.isArray(c.consumers) ? c.consumers : [];
    if (consumers.length < 2) missing.push("consumers");
    for (const k of consumers) if (!filled(k.acceptance)) missing.push(`consumers.${k.name}.acceptance`);
  }
  return { missing, unknowns, mismatches };
}

/** The settings every consumer's policy holds with the same value: only these may become a shared default. */
function commonPolicy(consumers) {
  const [first, ...rest] = consumers.map((k) => k.policy ?? {});
  if (!first) return {};
  return Object.fromEntries(Object.entries(first)
    .filter(([key, v]) => rest.every((p) => key in p && JSON.stringify(p[key]) === JSON.stringify(v))));
}

/** Which consumers take the shared implementation, which keep their own policy and proof, and the shared defaults. */
function sharing(consumers) {
  return {
    shared: consumers.filter((k) => k.fits === true).map((k) => k.name),
    local: consumers.filter((k) => k.fits !== true).map((k) => ({ name: k.name, policy: k.policy ?? {}, acceptance: k.acceptance })),
    defaults: commonPolicy(consumers),
  };
}

/** Net value over PASSES passes: the gain minus migration and upkeep, never the gross saving alone. Null if unmeasured. */
function value(c) {
  if (!isNum(c.gain?.perPass) || !isNum(c.cost?.migration) || !isNum(c.cost?.upkeepPerPass)) return null;
  const gross = PASSES * c.gain.perPass, upkeep = PASSES * c.cost.upkeepPerPass;
  return { passes: PASSES, gross, migration: c.cost.migration, upkeep, net: gross - c.cost.migration - upkeep };
}

/** The recommendation and its reasons, in the order the reference gives the rules. */
function decide(c, { missing, unknowns, mismatches }, v, share) {
  if (missing.length) return ["withheld", [`missing evidence: ${missing.join(", ")}`]];
  if (mismatches.length) return ["keep", [`behavior differs from the current implementation: ${mismatches.join(", ")}`]];
  if (c.support.adequate === false) return ["keep", ["the alternative's support is not adequate"]];
  if (c.licence.compatible === false) return ["keep", [`licence ${c.licence.id} is not compatible`]];
  if (share && !share.shared.length) return ["keep", ["no consumer fits the shared implementation"]];
  if (!v) return ["trial", ["the gain is not measured: trial it before any replacement"]];
  if (v.net <= 0) return ["keep", [`two-pass value is not positive (net ${v.net})`]];
  const doubts = [];
  if (c.gain.uncertain === true) doubts.push("the gain is uncertain");
  if (c.gain.measured !== true && !filled(c.gain.repair)) doubts.push("no demonstrated gain or required repair");
  doubts.push(...unknowns.filter((u) => u.startsWith("support.") || u.startsWith("licence.")).map((u) => `${u} unknown`));
  if (doubts.length) return ["trial", doubts];
  return ["replace", [`net value ${v.net} over ${PASSES} passes, rollback costed at ${c.rollback.cost}`]];
}

/** Evaluates one comparison (the reference's shape) into keep, trial, replace, or withheld with the missing evidence. */
export function evaluate(comparison) {
  const c = comparison ?? {};
  const found = audit(c);
  const v = value(c);
  const share = c.proposal === "share" && Array.isArray(c.consumers) ? sharing(c.consumers) : null;
  const [recommendation, reasons] = decide(c, found, v, share);
  return {
    subject: c.subject ?? null,
    recommendation,
    reasons,
    ...found,
    value: v,
    rollback: c.rollback ?? null,
    ...(share ? { sharing: share } : {}),
  };
}

function main(argv) {
  const file = argv[2];
  if (!file) {
    process.stderr.write("usage: node audit-options.mjs <comparison.json>\n");
    return 2;
  }
  let comparison;
  try {
    comparison = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    process.stderr.write(`audit-options: cannot read ${file}: ${e.message}\n`);
    return 2;
  }
  const result = evaluate(comparison);
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  return result.recommendation === "withheld" ? 1 : 0;
}

/** True when node started this file, also through a symlink (as in check-research.mjs, #506). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv);
