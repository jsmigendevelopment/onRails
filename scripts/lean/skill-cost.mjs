#!/usr/bin/env node
// #2572 (for #2481, #2482): ranks skills by a load-weighted context estimate from real runs: each skill's file-load
// count from usage.mjs times the installed byte size of its entry file (SKILL.md). This is an estimate only. It is not
// the startup context (context-size.mjs measures that) and not billed tokens: a load may be cached or truncated.
// Read-only: it reads the logs where they lie and the skills folder, writes only to stdout, and uses no network.
// Output holds skill names, counts and sizes only, so no text from a log can reach it (usage.mjs keeps only known names).
//   node scripts/lean/skill-cost.mjs [--json] [--skills <dir>] <log paths...>
// Exit 0: report printed. Exit 2: bad arguments or a missing log path.
import { existsSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BYTES_PER_TOKEN } from "./context-size.mjs";
import { countLogs, skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: skill-cost.mjs [--json] [--skills <dir>] <log paths...>";
const ENTRY = "SKILL.md";
export const LABEL = "Load-weighted estimate: file loads in the logs × installed entry-file bytes. Not startup context, not billed tokens.";

/** Installed byte size of each skill's entry file; 0 when a skill has none. */
export function entryBytes(dir, names) {
  return Object.fromEntries(names.map((n) => {
    const file = join(dir, n, ENTRY);
    return [n, existsSync(file) ? statSync(file).size : 0];
  }));
}

/** Ranked rows (largest estimate first, then by name) and totals, from usage counts and entry sizes. */
export function rankSkills(skills, bytes) {
  const rows = Object.entries(bytes).map(([skill, size]) => {
    const loads = skills[skill]?.loads ?? 0;
    const estimate = loads * size;
    return { skill, loads, bytes: size, estimate, tokens: Math.ceil(estimate / BYTES_PER_TOKEN) };
  });
  rows.sort((a, b) => b.estimate - a.estimate || a.skill.localeCompare(b.skill));
  const sum = (k) => rows.reduce((t, r) => t + r[k], 0);
  return { rows, totals: { skills: rows.length, loads: sum("loads"), estimate: sum("estimate"), tokens: Math.ceil(sum("estimate") / BYTES_PER_TOKEN) } };
}

/** Plain-text report: names, counts and sizes only. */
export function format(report, files) {
  const t = report.totals;
  const lines = [
    LABEL,
    `From ${files} log files. Tokens ≈ bytes / ${BYTES_PER_TOKEN}.`,
    "",
    "| Rank | Skill | Loads | Entry bytes | Estimate bytes | ≈ Tokens |",
    "|---|---|---|---|---|---|",
    ...report.rows.map((r, i) => `| ${i + 1} | ${r.skill} | ${r.loads} | ${r.bytes} | ${r.estimate} | ${r.tokens} |`),
    "",
    `Total: ${t.skills} skills, ${t.loads} loads, ${t.estimate} estimate bytes, ≈ ${t.tokens} tokens.`,
  ];
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  let json = false;
  let skillsDir = join(REPO, ".agents/skills");
  let bad = false;
  const paths = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--skills" && argv[i + 1]) skillsDir = argv[++i];
    else if (argv[i].startsWith("-")) bad = true;
    else paths.push(argv[i]);
  }
  if (bad || !paths.length) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const names = skillNames(skillsDir);
  let counts;
  try { counts = countLogs(paths, names); } catch (error) {
    process.stderr.write(`skill-cost: ${error.message}\n`);
    return 2;
  }
  const report = rankSkills(counts.skills, entryBytes(skillsDir, names));
  process.stdout.write(json ? `${JSON.stringify({ label: LABEL, files: counts.files, ...report }, null, 2)}\n` : format(report, counts.files));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
