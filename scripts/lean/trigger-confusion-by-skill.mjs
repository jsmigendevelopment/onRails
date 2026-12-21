// #3975 slice 4: how often a neighboring skill displaced the expected choice, per skill. Reads the same locally saved
// evaluation as trigger-confusion.mjs, with its reader (parseResults) and scoring (confusion), and gives one row per
// expected skill: its diversions out of its measured cases and each destination named, plus the companion's totals.
// Directions stay apart: build -> coordinate is in the build row, coordinate -> build in the coordinate row.
// A case with no recorded choice stays unavailable: counted in its skill's row, never scored, kept out of the measured
// denominator. The input file is only read.
// Usage: node scripts/lean/trigger-confusion-by-skill.mjs [--json] [--skills <dir>] <results.json>
// Input: as trigger-confusion.mjs. A case is put in a row only when its `expected` names a folder under the skills dir;
// any other case still counts in the totals and as "not attributed to a skill", unnamed. A choice that is not a kit
// skill counts as "unknown name", unnamed. Output holds known skill names and counts only: never case IDs, prompt text
// or unknown names.
// Exit 0 with the report; exit 2 on a usage or input error. Plain Node 22, no dependencies, no network.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { skillNames } from "./usage.mjs";
import { confusion, parseResults, renderConfusion } from "./trigger-confusion.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: node scripts/lean/trigger-confusion-by-skill.mjs [--json] [--skills <dir>] <results.json>";

/** Totals (the companion's counts), one row per expected kit skill with cases, and the count no row could take. */
export function confusionBySkill(cases, names) {
  const totals = confusion(cases, names);
  const known = new Set(names);
  const groups = new Map();
  let unattributed = 0;
  for (const c of cases) {
    const skill = c && typeof c === "object" && typeof c.expected === "string" ? c.expected : "";
    if (!known.has(skill)) { unattributed += 1; continue; }
    if (!groups.has(skill)) groups.set(skill, []);
    groups.get(skill).push(c);
  }
  const skills = [...groups.keys()].sort().map((skill) => {
    const r = confusion(groups.get(skill), names);
    const to = r.confused.map((p) => ({ skill: p.chosen, count: p.count }));
    const diverted = to.reduce((n, t) => n + t.count, 0);
    return { skill, measured: r.measured, correct: r.correct[skill] ?? 0, diverted, to, unknown: r.unknown, unavailable: r.unavailable };
  });
  return { totals, skills, unattributed };
}

/** The report: per-skill table, then the companion's totals. Known skill names and counts only. */
export function renderConfusionBySkill(r) {
  const rows = r.skills.map((s) => {
    const to = s.to.length ? s.to.map((t) => `${t.skill}: ${t.count}`).join(", ") : "none";
    return `| ${s.skill} | ${s.diverted} of ${s.measured} | ${to} | ${s.correct} | ${s.unknown} | ${s.unavailable} |`;
  });
  return [
    `Trigger confusion by skill: ${r.skills.length} skills, ${r.totals.measured} measured cases (${r.totals.unavailable} unavailable, not scored).`,
    "",
    "| Expected skill | Diverted (of measured) | Diverted to | Correct | Unknown name | Unavailable |",
    "|---|---|---|---|---|---|",
    ...(rows.length ? rows : ["| (none) | 0 of 0 | none | 0 | 0 | 0 |"]),
    "",
    `Not attributed to a skill (expected missing or not a kit skill): ${r.unattributed}`,
    "",
    "Totals (as trigger-confusion.mjs):",
    "",
    renderConfusion(r.totals),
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
  const report = confusionBySkill(parseResults(read(paths[0])), skillNames(skillsDir));
  process.stdout.write(`${json ? JSON.stringify(report, null, 2) : renderConfusionBySkill(report)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
