// #3975 slice 2: break the host comparison of trigger-hosts.mjs down by skill, so a description cut shows which skill's
// first choice moved on which host. Reads the same two locally saved host result sets, reuses trigger-hosts.mjs's
// reader (parseResults), first-choice rule (firstChoice) and totals (hostPairs, renderHosts), and prints those totals
// unchanged followed by one row per known skill:
//   - agreements: both hosts chose this skill first;
//   - chosen on the first host only: the first host chose it, the second chose another known skill (each named);
//   - chosen on the second host only: the second host chose it, the first chose another known skill (each named).
// Unpaired, unavailable and unknown-name cases stay in the totals only and never enter a row. The input files are only
// read. The report prints known skill names, counts and the two host labels; never sample IDs, kit revisions or prompts.
// Usage: node scripts/lean/trigger-hosts-by-skill.mjs [--json] [--skills <dir>] [<name>=]<first-host.json> [<name>=]<second-host.json>
//   e.g. node scripts/lean/trigger-hosts-by-skill.mjs claude=claude-results.json codex=codex-results.json
// Exit 0 with the report; exit 2 on a usage or input error (the same errors trigger-hosts.mjs refuses).
// Plain Node 22, no dependencies, no network.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { skillNames } from "./usage.mjs";
import { firstChoice, hostPairs, parseResults, renderHosts } from "./trigger-hosts.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: node scripts/lean/trigger-hosts-by-skill.mjs [--json] [--skills <dir>] [<name>=]<first-host.json> [<name>=]<second-host.json>";

const recorded = (v) => typeof v === "string" && v.trim() !== "";

/** Observed first choices keyed by sample ID and kit revision, the same keys hostPairs pairs on. */
function choices(cases) {
  const map = new Map();
  for (const c of cases) {
    if (!c || typeof c !== "object" || !recorded(c.id) || !recorded(c.kit)) continue;
    map.set(`${c.id}\0${c.kit}`, firstChoice(c));
  }
  return map;
}

const bump = (obj, k) => { obj[k] = (obj[k] ?? 0) + 1; };

/**
 * Totals from hostPairs plus a per-skill breakdown of the scored pairs (both first choices observed and known).
 * Each row: { skill, agree, firstOnly, toSecond: { <second host's choice>: n }, secondOnly, fromFirst: { <first host's
 * choice>: n } }. Rows are sorted by skill name; a skill with no scored pair has no row.
 */
export function hostPairsBySkill(first, second, names) {
  const totals = hostPairs(first, second, names); // validates the input (repeated keys throw) before the breakdown
  const known = new Set(names);
  const a = choices(first);
  const b = choices(second);
  const rows = new Map();
  const row = (s) => {
    if (!rows.has(s)) rows.set(s, { skill: s, agree: 0, firstOnly: 0, toSecond: {}, secondOnly: 0, fromFirst: {} });
    return rows.get(s);
  };
  for (const [k, cx] of a) {
    if (!b.has(k)) continue;
    const cy = b.get(k);
    if (cx === undefined || cy === undefined || !known.has(cx) || !known.has(cy)) continue;
    if (cx === cy) {
      row(cx).agree += 1;
      continue;
    }
    const rx = row(cx);
    rx.firstOnly += 1;
    bump(rx.toSecond, cy);
    const ry = row(cy);
    ry.secondOnly += 1;
    bump(ry.fromFirst, cx);
  }
  const skills = [...rows.values()].sort((p, q) => (p.skill < q.skill ? -1 : p.skill > q.skill ? 1 : 0));
  return { totals, skills };
}

const named = (counts) => Object.keys(counts).sort().map((s) => `${s} ${counts[s]}`).join(", ");

/** The report: hostPairs' totals as trigger-hosts.mjs prints them, then one row per skill. */
export function renderHostsBySkill(r, labels = ["first host", "second host"]) {
  const [p, q] = labels;
  const lines = [renderHosts(r.totals, labels), "", `By first skill choice (${r.totals.agree + r.totals.disagree} scored pairs):`, ""];
  if (!r.skills.length) return [...lines, "No scored pairs."].join("\n");
  lines.push(`| Skill | Agreements | Chosen on ${p} only | ${q} chose instead | Chosen on ${q} only | ${p} chose instead |`);
  lines.push("|---|---|---|---|---|---|");
  for (const s of r.skills) {
    lines.push(`| ${s.skill} | ${s.agree} | ${s.firstOnly} | ${named(s.toSecond) || "-"} | ${s.secondOnly} | ${named(s.fromFirst) || "-"} |`);
  }
  return lines.join("\n");
}

function read(path) {
  try { return readFileSync(resolve(path), "utf8"); } catch (e) { throw new Error(`cannot read a results file (${e.code ?? "error"})`); }
}

/** `name=path` names a host; a bare path takes the default label (as in trigger-hosts.mjs). */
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
  const report = hostPairsBySkill(parseResults(read(hosts[0].path)), parseResults(read(hosts[1].path)), skillNames(skillsDir));
  const labels = hosts.map((h) => h.label);
  process.stdout.write(`${json ? JSON.stringify({ hosts: labels, ...report }, null, 2) : renderHostsBySkill(report, labels)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
