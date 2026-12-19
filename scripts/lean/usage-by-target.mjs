#!/usr/bin/env node
// #2669 (for #2481): per-skill invocations and file loads for each kit target, Claude Code and Codex, from log groups
// the person supplies separately, so a skill only one client uses shows up. Reuses #2479's counting in usage.mjs.
//   node scripts/lean/usage-by-target.mjs [--json] [--skills <dir>] --claude <log path>... --codex <log path>...
// Each flag takes one path and may repeat; a folder is read whole, recursively. Both groups are required. The logs are
// read where they lie and never copied. The output holds only kit skill names and counts: a name counts only if it is
// a folder under the skills dir, so no log text, path or project name can reach it. Exit 2: bad arguments or a
// missing log path. usage.mjs and its report are unchanged.
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { countLogs, skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: usage-by-target.mjs [--json] [--skills <dir>] --claude <log path>... --codex <log path>...";
/** The kit targets, in column order, with the flag that supplies each one's logs. */
export const TARGETS = [
  { key: "claude", flag: "--claude", label: "Claude Code" },
  { key: "codex", flag: "--codex", label: "Codex" },
];

/** Per-skill counts for each target and their total, from `groups` ({ claude: [paths], codex: [paths] }). */
export function usageByTarget(groups, names) {
  const byTarget = Object.fromEntries(TARGETS.map((t) => [t.key, countLogs(groups[t.key], names)]));
  const skills = {};
  for (const name of Object.keys(byTarget[TARGETS[0].key].skills)) {
    const row = {};
    for (const t of TARGETS) row[t.key] = { ...byTarget[t.key].skills[name] };
    row.total = {
      invocations: TARGETS.reduce((n, t) => n + row[t.key].invocations, 0),
      loads: TARGETS.reduce((n, t) => n + row[t.key].loads, 0),
    };
    skills[name] = row;
  }
  const logs = Object.fromEntries(TARGETS.map((t) => [t.key, { files: byTarget[t.key].files, lines: byTarget[t.key].lines }]));
  return { logs, skills };
}

/** Markdown report: skill names and counts only. */
export function format(result) {
  const head = TARGETS.flatMap((t) => [`${t.label} invocations`, `${t.label} loads`]).concat("Total invocations", "Total loads");
  const rows = Object.entries(result.skills).map(([name, r]) => {
    const cells = TARGETS.flatMap((t) => [r[t.key].invocations, r[t.key].loads]).concat(r.total.invocations, r.total.loads);
    return `| ${name} | ${cells.join(" | ")} |`;
  });
  const logs = TARGETS.map((t) => `${t.label} ${result.logs[t.key].files} log files (${result.logs[t.key].lines} lines)`);
  return [
    `Skill use by target, from ${logs.join(" and ")}.`,
    "",
    `| Skill | ${head.join(" | ")} |`,
    `|---|${head.map(() => "---").join("|")}|`,
    ...rows,
    "",
  ].join("\n");
}

function parse(argv) {
  const opts = { json: false, skills: join(REPO, ".agents/skills"), groups: Object.fromEntries(TARGETS.map((t) => [t.key, []])) };
  for (let i = 0; i < argv.length; i += 1) {
    const target = TARGETS.find((t) => t.flag === argv[i]);
    const value = argv[i + 1];
    if (argv[i] === "--json") opts.json = true;
    else if ((target || argv[i] === "--skills") && value && !value.startsWith("--")) {
      if (target) opts.groups[target.key].push(value);
      else opts.skills = value;
      i += 1;
    } else throw new Error(USAGE);
  }
  if (TARGETS.some((t) => opts.groups[t.key].length === 0)) throw new Error(USAGE);
  return opts;
}

function main(argv) {
  const opts = parse(argv);
  const result = usageByTarget(opts.groups, skillNames(opts.skills));
  process.stdout.write(opts.json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); } catch (e) {
    // usage.mjs's errors name no path; the usage line names none either.
    process.stderr.write(`usage-by-target: ${e.message}\n`);
    process.exitCode = 2;
  }
}
