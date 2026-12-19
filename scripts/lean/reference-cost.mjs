#!/usr/bin/env node
// #2971 slice 1 (M1, for #2482): prices each skill-file read by the file actually opened. skill-cost.mjs multiplies
// every load by SKILL.md's size; once M1 moves detail into references, a reference read costs that reference's bytes,
// not the entry's. This keeps both numbers side by side per skill. An estimate only: not startup context, not billed tokens.
// Calls come from usage.mjs's log reader. A path in a log is priced only when it names a file in the supplied kit
// inventory (the skills folder): any other path, a missing file or `..` counts as one unresolved read, never printed.
// One call that names the same file twice counts one read of it.
// Read-only: it reads the logs where they lie and the skills folder, writes only to stdout, and uses no network.
//   node scripts/lean/reference-cost.mjs [--json] [--skills <dir>] <log paths...>
// Input: a skills folder (<name>/SKILL.md, <name>/references/**) and log files or folders that usage.mjs reads.
// Output (--json): { label, files, skills: { <skill>: { entryReads, entryBytes, referenceReads, referenceBytes,
//   unresolved, loadWeighted } }, totals: { ...the same keys summed } }. Bytes are UTF-8 file sizes.
//   loadWeighted = (entry + reference reads) × entry size, the skill-cost.mjs estimate, for comparison.
// Exit 0: report printed. Exit 2: bad arguments or a missing log path.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { callsInLine, skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: reference-cost.mjs [--json] [--skills <dir>] <log paths...>";
const ENTRY = "SKILL.md";
// usage.mjs's SKILL_FILE, with the file inside the skill captured so it can be looked up in the inventory.
const SKILL_FILE = /(?:^|[\s"'=/])skills\/([A-Za-z0-9_-]+)\/(SKILL\.md|references\/[A-Za-z0-9_./-]+)/g;
const KEYS = ["entryReads", "entryBytes", "referenceReads", "referenceBytes", "unresolved", "loadWeighted"];
export const LABEL = "Read-weighted estimate: each read × the bytes of the file it opened. Not startup context, not billed tokens.";

/** The kit inventory: "<skill>/<file>" → UTF-8 byte size, for each skill's entry and every file under references/. */
export function kitFiles(dir, names) {
  const files = new Map();
  const walk = (skill, rel) => {
    for (const n of readdirSync(join(dir, skill, rel)).sort()) {
      const sub = `${rel}/${n}`;
      const st = statSync(join(dir, skill, sub));
      if (st.isDirectory()) walk(skill, sub);
      else files.set(`${skill}/${sub}`, st.size);
    }
  };
  for (const skill of names) {
    const entry = join(dir, skill, ENTRY);
    if (existsSync(entry)) files.set(`${skill}/${ENTRY}`, statSync(entry).size);
    if (existsSync(join(dir, skill, "references"))) walk(skill, "references");
  }
  return files;
}

/** Every skill at zero. */
export function emptyCosts(names) {
  return Object.fromEntries(names.map((n) => [n, Object.fromEntries(KEYS.map((k) => [k, 0]))]));
}

/** Adds the skill-file reads in one call to `costs`; each distinct file in a call counts once. */
export function countCall(costs, files, call) {
  const seen = new Set();
  for (const where of [call.file, call.command]) {
    if (!where) continue;
    for (const m of where.matchAll(SKILL_FILE)) {
      const row = costs[m[1]];
      if (!row) continue; // not a kit skill: usage.mjs counts it under "(other)", there is no file to price
      const key = `${m[1]}/${m[2].replace(/[.]+$/, "")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!files.has(key)) row.unresolved += 1;
      else if (key.endsWith(`/${ENTRY}`)) { row.entryReads += 1; row.entryBytes += files.get(key); }
      else { row.referenceReads += 1; row.referenceBytes += files.get(key); }
    }
  }
}

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** Per-skill read costs and totals across every log file under `paths`, priced from the skills folder `dir`. */
export function referenceCost(paths, dir) {
  const names = skillNames(dir);
  const files = kitFiles(dir, names);
  const skills = emptyCosts(names);
  let count = 0;
  for (const file of paths.flatMap((p) => logFiles(resolve(p)))) {
    count += 1;
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      for (const call of callsInLine(line)) countCall(skills, files, call);
    }
  }
  for (const [skill, row] of Object.entries(skills)) {
    row.loadWeighted = (row.entryReads + row.referenceReads) * (files.get(`${skill}/${ENTRY}`) ?? 0);
  }
  const totals = Object.fromEntries(KEYS.map((k) => [k, Object.values(skills).reduce((t, r) => t + r[k], 0)]));
  return { label: LABEL, files: count, skills, totals };
}

/** Plain-text report: kit skill names and numbers only. */
export function format(report) {
  const row = (name, r) => `| ${name} | ${r.entryReads} | ${r.entryBytes} | ${r.referenceReads} | ${r.referenceBytes} | ${r.unresolved} | ${r.loadWeighted} |`;
  return [
    LABEL,
    `From ${report.files} log files. Load-weighted = every read × entry bytes (skill-cost.mjs), for comparison.`,
    "",
    "| Skill | Entry reads | Entry bytes | Reference reads | Reference bytes | Unresolved | Load-weighted bytes |",
    "|---|---|---|---|---|---|---|",
    ...Object.entries(report.skills).map(([n, r]) => row(n, r)),
    row("Total", report.totals),
    "",
  ].join("\n");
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
  let report;
  try { report = referenceCost(paths, skillsDir); } catch (error) {
    process.stderr.write(`reference-cost: ${error.message}\n`);
    return 2;
  }
  process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
