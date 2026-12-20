// #3091 slice 2: find skill selections that differ between the two installed hosts. Reads two locally saved host result
// sets for the same sample and pairs their cases by sample ID and kit revision. A pair whose two observed first skill
// choices are the same is an agreement; different, a disagreement. A case on one host only is unpaired. A paired case
// with no observed first choice on either side, or a record missing its sample ID or kit revision, is unavailable and
// kept out of the measured denominator.
// Usage: node scripts/lean/trigger-hosts.mjs [--json] [--skills <dir>] [<name>=]<first-host.json> [<name>=]<second-host.json>
//   e.g. node scripts/lean/trigger-hosts.mjs claude=claude-results.json codex=codex-results.json
// Input (each file): a JSON array, an object with a `cases` array, or JSON Lines, one record per case:
//   { "id": "<opaque sample id>", "kit": "<kit revision>", "chosen": "<first skill the run actually picked>" }
// When `chosen` is absent, the first entry of a `choices` array is the first choice; later entries are never read. A
// first choice that is absent, null or empty is not an observation. Any other field (prompt text included) is never
// read. Only names that are folders under the skills dir (usage.mjs skillNames) are scored; a pair naming anything else
// counts as "unknown name", unnamed. The report prints counts and the two host labels only.
// Exit 0 with the report; exit 2 on a usage or input error (including a repeated sample ID and kit revision in one file).
// Plain Node 22, no dependencies, no network.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: node scripts/lean/trigger-hosts.mjs [--json] [--skills <dir>] [<name>=]<first-host.json> [<name>=]<second-host.json>";

/** The case records in a saved host result file: a JSON array, `{ cases: [...] }`, or JSON Lines. */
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

/** The observed first skill choice of one record, or undefined when none was observed. */
export function firstChoice(c) {
  if (c.chosen !== undefined) return recorded(c.chosen) ? c.chosen : undefined;
  return Array.isArray(c.choices) && recorded(c.choices[0]) ? c.choices[0] : undefined;
}

/** Cases keyed by sample ID and kit revision. Records without both keys are returned apart as unkeyed. */
function keyed(cases, side) {
  const map = new Map();
  let unkeyed = 0;
  for (const c of cases) {
    if (!c || typeof c !== "object" || !recorded(c.id) || !recorded(c.kit)) {
      unkeyed += 1;
      continue;
    }
    const k = `${c.id}\0${c.kit}`;
    if (map.has(k)) throw new Error(`the ${side} host file repeats a sample id and kit revision`);
    map.set(k, c);
  }
  return { map, unkeyed };
}

/** Host-pair counts: agreements, disagreements, unknown names, unpaired per side and unavailable. Counts only. */
export function hostPairs(first, second, names) {
  const known = new Set(names);
  const a = keyed(first, "first");
  const b = keyed(second, "second");
  const r = {
    measured: 0, agree: 0, disagree: 0, unknown: 0,
    unpaired: 0, onlyFirst: 0, onlySecond: 0, unavailable: a.unkeyed + b.unkeyed,
  };
  for (const k of new Set([...a.map.keys(), ...b.map.keys()])) {
    const x = a.map.get(k);
    const y = b.map.get(k);
    if (!x || !y) {
      r.unpaired += 1;
      r[x ? "onlyFirst" : "onlySecond"] += 1;
      continue;
    }
    const cx = firstChoice(x);
    const cy = firstChoice(y);
    if (cx === undefined || cy === undefined) {
      r.unavailable += 1;
      continue;
    }
    r.measured += 1;
    if (!known.has(cx) || !known.has(cy)) r.unknown += 1;
    else r[cx === cy ? "agree" : "disagree"] += 1;
  }
  return r;
}

/** The report: counts and the two host labels only, no sample IDs, kit revisions, prompt text or skill names. */
export function renderHosts(r, labels = ["first host", "second host"]) {
  const [p, q] = labels;
  return [
    `Host selections from ${r.measured} measured paired cases, ${p} vs ${q} (${r.unavailable} unavailable, ${r.unpaired} unpaired, not scored).`,
    "",
    "| Result | Cases |",
    "|---|---|",
    `| same first skill (agreement) | ${r.agree} |`,
    `| different first skill (disagreement) | ${r.disagree} |`,
    `| unknown name (not a kit skill) | ${r.unknown} |`,
    `| only on ${p} (unpaired) | ${r.onlyFirst} |`,
    `| only on ${q} (unpaired) | ${r.onlySecond} |`,
    "",
    `Agreements: ${r.agree}`,
    `Disagreements: ${r.disagree}`,
    `Unpaired (on one host only): ${r.unpaired}`,
    `Unknown name (not a kit skill): ${r.unknown}`,
    `Unavailable (no observed first choice, sample ID or kit revision): ${r.unavailable}`,
  ].join("\n");
}

function read(path) {
  try { return readFileSync(resolve(path), "utf8"); } catch (e) { throw new Error(`cannot read a results file (${e.code ?? "error"})`); }
}

/** `name=path` names a host; a bare path takes the default label. */
function hostArg(arg, fallback) {
  const m = /^([A-Za-z][\w-]{0,31})=(.+)$/.exec(arg);
  return m ? { label: m[1], path: m[2] } : { label: fallback, path: arg };
}

function main(argv) {
  let json = false;
  let skillsDir = join(REPO, ".agents/skills");
  const args = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--skills" && argv[i + 1]) skillsDir = argv[++i];
    else if (argv[i].startsWith("--")) throw new Error(USAGE);
    else args.push(argv[i]);
  }
  if (args.length !== 2) throw new Error(USAGE);
  const hosts = [hostArg(args[0], "first host"), hostArg(args[1], "second host")];
  if (hosts[0].label === hosts[1].label && hosts[0].label !== "first host") throw new Error("the two hosts need different names");
  const report = hostPairs(parseResults(read(hosts[0].path)), parseResults(read(hosts[1].path)), skillNames(skillsDir));
  const labels = hosts.map((h) => h.label);
  process.stdout.write(`${json ? JSON.stringify({ hosts: labels, ...report }, null, 2) : renderHosts(report, labels)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
