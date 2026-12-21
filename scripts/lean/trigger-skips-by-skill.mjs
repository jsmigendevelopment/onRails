// #3975 slice 3: separate completed misses from failed launches for each skill. Reads the same locally saved evaluation
// as trigger-skips.mjs, with its reader (parseResults) and scoring (skips), and gives one row per expected skill plus the
// companion's totals. A run that did not complete (a failed launch, a timeout) or lacks evidence stays unavailable:
// counted in its skill's row, never scored, kept out of the measured denominator. The input file is only read.
// Usage: node scripts/lean/trigger-skips-by-skill.mjs [--json] [--skills <dir>] <results.json>
// Input: as trigger-skips.mjs. A case is put in a row only when its `expected` names a folder under the skills dir; any
// other case still counts in the totals and as "not attributed to a skill", unnamed. Output holds known skill names
// and counts only: never case IDs, prompt text or unknown names.
// Exit 0 with the report; exit 2 on a usage or input error (including a repeated case id).
// Plain Node 22, no dependencies, no network.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { skillNames } from "./usage.mjs";
import { parseResults, renderSkips, skips } from "./trigger-skips.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: node scripts/lean/trigger-skips-by-skill.mjs [--json] [--skills <dir>] <results.json>";

/** Totals (the companion's counts), one row per expected kit skill with cases, and the count no row could take. */
export function skipsBySkill(cases, names) {
  const totals = skips(cases, names);
  const known = new Set(names);
  const groups = new Map();
  let unattributed = 0;
  for (const c of cases) {
    const skill = c && typeof c === "object" && typeof c.expected === "string" ? c.expected : "";
    if (!known.has(skill)) { unattributed += 1; continue; }
    if (!groups.has(skill)) groups.set(skill, []);
    groups.get(skill).push(c);
  }
  const skills = [...groups.keys()].sort().map((skill) => ({ skill, ...skips(groups.get(skill), names) }));
  return { totals, skills, unattributed };
}

/** The report: per-skill table, then the companion's totals. Known skill names and counts only. */
export function renderSkipsBySkill(r) {
  const rows = r.skills.map((s) =>
    `| ${s.skill} | ${s.matching} | ${s.missed} | ${s.elsewhere} | ${s.unknown} | ${s.measured} | ${s.unavailable} (${s.notCompleted} not completed, ${s.missingEvidence} missing evidence) |`);
  return [
    `Trigger skips by skill: ${r.skills.length} skills, ${r.totals.measured} completed cases (${r.totals.unavailable} unavailable, not scored).`,
    "",
    "| Expected skill | Matching | Missed (no skill) | Routed elsewhere | Unknown name | Measured | Unavailable |",
    "|---|---|---|---|---|---|---|",
    ...(rows.length ? rows : ["| (none) | 0 | 0 | 0 | 0 | 0 | 0 |"]),
    "",
    `Not attributed to a skill (expected missing or not a kit skill): ${r.unattributed}`,
    "",
    "Totals (as trigger-skips.mjs):",
    "",
    renderSkips(r.totals),
  ].join("\n");
}

function read(path) {
  try { return readFileSync(resolve(path), "utf8"); } catch (e) { throw new Error(`cannot read the results file (${e.code ?? "error"})`); }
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
  if (paths.length !== 1) throw new Error(USAGE);
  const report = skipsBySkill(parseResults(read(paths[0])), skillNames(skillsDir));
  process.stdout.write(`${json ? JSON.stringify(report, null, 2) : renderSkipsBySkill(report)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
