// #2668: repeat full skill-entry reads within one session, apart from first reads, built on #2479's log counting.
//   node scripts/lean/session-overlap.mjs [--json] [--skills <dir>] <session log paths...>
// Each log file is one session; a folder is read whole, recursively. A full entry read is a read of a skill's SKILL.md
// (a Read tool call or a shell command naming it). The first one per skill per session is a first read, every later one
// in that session a repeat. Commands (the Skill tool, slash commands) and reads under a skill's references/ are counted
// apart and never as entry reads. Counts are summed per skill across sessions. A skill name shows only if it is a folder
// under the skills dir, as in usage.mjs, so the output holds counts and kit skill names only: no log text, paths or
// project names. Exit 2: bad arguments or a missing log path.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { callsInLine, countCall, emptyCounts, skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: session-overlap.mjs [--json] [--skills <dir>] <session log paths...>";
const OTHER = "(other)";
const ENTRY_FILE = /(?:^|[\s"'=/])skills\/([A-Za-z0-9_-]+)\/SKILL\.md/g;
const FIELDS = ["first", "repeat", "references", "commands"];

const zero = () => Object.fromEntries(FIELDS.map((f) => [f, 0]));

/** The skill names whose SKILL.md one call reads, once per mention, mapped onto `names` or "(other)". */
function entryReads(call, names) {
  const found = [];
  for (const where of [call.file, call.command]) {
    if (where) for (const m of where.matchAll(ENTRY_FILE)) found.push(names.includes(m[1]) ? m[1] : OTHER);
  }
  return found;
}

/** Adds one session's log text to `skills` ({ name: { first, repeat, references, commands } }). */
export function addSession(skills, text, names) {
  const seen = new Set();
  const row = (name) => (skills[name] ??= zero());
  for (const line of text.split(/\r?\n/)) {
    for (const call of callsInLine(line)) {
      const counts = emptyCounts(names);
      countCall(counts, call);
      const entries = entryReads(call, names);
      for (const name of entries) {
        row(name)[seen.has(name) ? "repeat" : "first"] += 1;
        seen.add(name);
      }
      for (const [name, c] of Object.entries(counts.skills)) {
        const references = c.loads - entries.filter((e) => e === name).length;
        if (references > 0) row(name).references += references;
        if (c.invocations > 0) row(name).commands += c.invocations;
      }
    }
  }
  return skills;
}

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** The report for the session logs under `paths`: session count, per-skill rows in name order, and their total. */
export function sessionOverlap(paths, names) {
  const files = paths.flatMap((p) => logFiles(resolve(p)));
  const skills = {};
  for (const file of files) addSession(skills, readFileSync(file, "utf8"), names);
  const sorted = Object.fromEntries(Object.keys(skills).sort().map((n) => [n, skills[n]]));
  const total = zero();
  for (const row of Object.values(sorted)) for (const f of FIELDS) total[f] += row[f];
  return { sessions: files.length, skills: sorted, total };
}

function format(report) {
  const line = (name, r) => `| ${name} | ${FIELDS.map((f) => r[f]).join(" | ")} |`;
  return [
    `Skill entry reads per session, summed over ${report.sessions} sessions (counts only).`,
    "",
    "| Skill | First reads | Repeat reads | Reference reads | Commands |",
    "|---|---|---|---|---|",
    ...Object.entries(report.skills).map(([n, r]) => line(n, r)),
    line("total", report.total),
    "",
  ].join("\n");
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
  if (!paths.length) throw new Error(USAGE);
  const report = sessionOverlap(paths, skillNames(skillsDir));
  process.stdout.write(json ? `${JSON.stringify(report)}\n` : format(report));
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
