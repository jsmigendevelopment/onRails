#!/usr/bin/env node
// #2620 (for #2481, #2482): splits each skill's file loads from usage.mjs into entry reads (SKILL.md) and reference
// reads (references/...), so moving detail into a reference can be checked against real runs: did it save a read?
// Entry + reference always equals usage.mjs's "File loads" count for the same logs. It uses the same log reader.
// Read-only: it reads the logs where they lie and the skills folder, writes only to stdout, and uses no network.
// Output holds kit skill names and counts only. A name that is not a kit skill counts under "(other)".
//   node scripts/lean/load-kinds.mjs [--json] [--skill <name>] [--skills <dir>] <log paths...>
// Exit 0: report printed. Exit 2: bad arguments, an unknown skill or a missing log path.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { callsInLine, skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: load-kinds.mjs [--json] [--skill <name>] [--skills <dir>] <log paths...>";
const OTHER = "(other)";
// Same match as usage.mjs's SKILL_FILE, with the kind captured.
const SKILL_FILE = /(?:^|[\s"'=/])skills\/([A-Za-z0-9_-]+)\/(SKILL\.md|references\/)/g;

/** Every skill (and "(other)") at zero. */
export function emptyKinds(names) {
  return Object.fromEntries([...names, OTHER].map((n) => [n, { loads: 0, entry: 0, reference: 0 }]));
}

/** Adds the skill-file loads in one call to `kinds`. */
export function countKinds(kinds, call) {
  for (const where of [call.file, call.command]) {
    if (!where) continue;
    for (const m of where.matchAll(SKILL_FILE)) {
      const row = kinds[Object.hasOwn(kinds, m[1]) && m[1] !== OTHER ? m[1] : OTHER];
      row.loads += 1;
      row[m[2] === "SKILL.md" ? "entry" : "reference"] += 1;
    }
  }
}

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** Entry and reference reads per skill across every log file under `paths`. */
export function countLoadKinds(paths, names) {
  const kinds = emptyKinds(names);
  let files = 0;
  for (const file of paths.flatMap((p) => logFiles(resolve(p)))) {
    files += 1;
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      for (const call of callsInLine(line)) countKinds(kinds, call);
    }
  }
  return { files, skills: kinds };
}

/** Plain-text report: names and counts only. */
export function format(report) {
  const rows = Object.entries(report.skills).map(([n, k]) => `| ${n} | ${k.loads} | ${k.entry} | ${k.reference} |`);
  return [
    `Skill file loads split by kind, from ${report.files} log files. Loads = entry reads + reference reads.`,
    "",
    "| Skill | Loads | Entry reads | Reference reads |",
    "|---|---|---|---|",
    ...rows,
    "",
  ].join("\n");
}

function parse(argv) {
  const opts = { json: false, skill: undefined, skillsDir: join(REPO, ".agents/skills"), paths: [] };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") opts.json = true;
    else if (argv[i] === "--skill" && argv[i + 1]) opts.skill = argv[++i];
    else if (argv[i] === "--skills" && argv[i + 1]) opts.skillsDir = argv[++i];
    else if (argv[i].startsWith("-")) return undefined;
    else opts.paths.push(argv[i]);
  }
  return opts.paths.length ? opts : undefined;
}

function main(argv) {
  const opts = parse(argv);
  if (!opts) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const names = skillNames(opts.skillsDir);
  if (opts.skill !== undefined && !names.includes(opts.skill)) {
    process.stderr.write("load-kinds: --skill names no skill in the skills folder\n");
    return 2;
  }
  let report;
  try { report = countLoadKinds(opts.paths, names); } catch (error) {
    process.stderr.write(`load-kinds: ${error.message}\n`);
    return 2;
  }
  if (opts.skill !== undefined) report.skills = { [opts.skill]: report.skills[opts.skill] };
  process.stdout.write(opts.json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
