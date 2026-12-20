// #3091 slice 1: compare observed skill selections on the same prompt sample, before and after a description change.
// Reads two locally saved evaluations of the same sample and pairs their cases by opaque case ID and host. A pair whose
// case was matched before and after is retained; one matched before and routed elsewhere after is changed. Only actual
// recorded choices are counted: a case with no recorded choice on either side, or present on one side only, is
// unavailable and kept out of the measured denominator.
// Usage: node scripts/lean/trigger-pairs.mjs [--json] [--skills <dir>] <before.json> <after.json>
// Input (each file): a JSON array, an object with a `cases` array, or JSON Lines, one record per case and host:
//   { "id": "<opaque case id>", "host": "<host name>", "expected": "<skill>", "chosen": "<skill the run actually picked>" }
// A `chosen` that is absent, null or empty is not a recorded choice. The two sides must agree on `expected`, else the
// pair is unavailable. Any other field (prompt text included) is never read. Only names that are folders under the
// skills dir (usage.mjs skillNames) are scored; a pair naming anything else counts as "unknown name", unnamed.
// Exit 0 with the report; exit 2 on a usage or input error (including a repeated id and host in one file).
// Plain Node 22, no dependencies, no network.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: node scripts/lean/trigger-pairs.mjs [--json] [--skills <dir>] <before.json> <after.json>";

/** The case records in a saved evaluation file: a JSON array, `{ cases: [...] }`, or JSON Lines. */
export function parseResults(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text.split(/\r?\n/).filter((l) => l.trim()).map((l, i) => {
      try { return JSON.parse(l); } catch { throw new Error(`results line ${i + 1} is not JSON`); }
    });
  }
  const cases = Array.isArray(data) ? data : data?.cases;
  if (!Array.isArray(cases)) throw new Error("results must be a JSON array, { cases: [...] } or JSON Lines");
  return cases;
}

const recorded = (v) => typeof v === "string" && v.trim() !== "";

/** Cases keyed by id and host. Records without both keys are returned apart as unkeyed. */
function keyed(cases, side) {
  const map = new Map();
  let unkeyed = 0;
  for (const c of cases) {
    if (!c || typeof c !== "object" || !recorded(c.id) || !recorded(c.host)) {
      unkeyed += 1;
      continue;
    }
    const k = `${c.id}\0${c.host}`;
    if (map.has(k)) throw new Error(`the ${side} file repeats a case id and host`);
    map.set(k, c);
  }
  return { map, unkeyed };
}

/** Paired counts: retained, changed, gained, still missed, unknown names and unavailable. Counts only. */
export function pairs(before, after, names) {
  const known = new Set(names);
  const b = keyed(before, "before");
  const a = keyed(after, "after");
  const r = { measured: 0, retained: 0, changed: 0, gained: 0, missed: 0, unknown: 0, unavailable: b.unkeyed + a.unkeyed };
  for (const k of new Set([...b.map.keys(), ...a.map.keys()])) {
    const x = b.map.get(k);
    const y = a.map.get(k);
    if (!x || !y || !recorded(x.expected) || x.expected !== y.expected || !recorded(x.chosen) || !recorded(y.chosen)) {
      r.unavailable += 1;
      continue;
    }
    r.measured += 1;
    if (![x.expected, x.chosen, y.chosen].every((n) => known.has(n))) r.unknown += 1;
    else if (x.chosen === x.expected) r[y.chosen === x.expected ? "retained" : "changed"] += 1;
    else r[y.chosen === x.expected ? "gained" : "missed"] += 1;
  }
  return r;
}

/** The report: counts only, no case IDs, hosts, prompt text or skill names. */
export function renderPairs(r) {
  return [
    `Trigger pairs from ${r.measured} measured cases (${r.unavailable} unavailable, not scored).`,
    "",
    "| Before | After | Cases |",
    "|---|---|---|",
    `| expected skill | expected skill (retained) | ${r.retained} |`,
    `| expected skill | another skill (changed) | ${r.changed} |`,
    `| another skill | expected skill (gained) | ${r.gained} |`,
    `| another skill | another skill (still missed) | ${r.missed} |`,
    "",
    `Retained: ${r.retained}`,
    `Changed: ${r.changed}`,
    `Unknown name (not a kit skill): ${r.unknown}`,
    `Unavailable (no recorded choice on both sides): ${r.unavailable}`,
  ].join("\n");
}

function read(path) {
  try { return readFileSync(resolve(path), "utf8"); } catch (e) { throw new Error(`cannot read a results file (${e.code ?? "error"})`); }
}

function main(argv) {
  let json = false;
  let skillsDir = join(REPO, ".agents/skills");
  const paths = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--skills" && argv[i + 1]) skillsDir = argv[++i];
    else if (argv[i].startsWith("--")) throw new Error(USAGE);
    else paths.push(argv[i]);
  }
  if (paths.length !== 2) throw new Error(USAGE);
  const report = pairs(parseResults(read(paths[0])), parseResults(read(paths[1])), skillNames(skillsDir));
  process.stdout.write(`${json ? JSON.stringify(report, null, 2) : renderPairs(report)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
