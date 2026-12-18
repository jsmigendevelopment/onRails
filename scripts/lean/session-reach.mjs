// #2619: how many sessions reach each skill. One transcript file is one session, and a skill counts once in a session
// that loads or invokes it, however often. Raw call counts stay beside the reach.
// Usage: node scripts/lean/session-reach.mjs [--json] [--skills <dir>] <transcript paths...>
// Local inputs only: a folder is read whole, each file in it one session. The report holds only kit skill names and
// counts, through usage.mjs's own call parsing, so no text from a transcript reaches the output.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { callsInLine, countCall, emptyCounts, skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: node scripts/lean/session-reach.mjs [--json] [--skills <dir>] <transcript paths...>";

/** Per skill: the sessions that reach it, out of every session, and its raw invocation and file-load counts. */
export function sessionReach(paths, names) {
  const files = paths.flatMap((p) => sessionFiles(resolve(p)));
  const reach = Object.fromEntries(Object.keys(emptyCounts(names).skills).map((n) => [n, { sessions: 0, invocations: 0, loads: 0 }]));
  for (const file of files) {
    const counts = emptyCounts(names);
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) for (const call of callsInLine(line)) countCall(counts, call);
    for (const [name, c] of Object.entries(counts.skills)) {
      if (c.invocations + c.loads > 0) reach[name].sessions += 1;
      reach[name].invocations += c.invocations;
      reach[name].loads += c.loads;
    }
  }
  return { sessions: files.length, skills: reach };
}

function sessionFiles(path) {
  if (!existsSync(path)) throw new Error("a transcript path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => sessionFiles(join(path, n)));
}

/** The report: names and counts only. */
export function renderReach({ sessions, skills }) {
  return [
    `Session reach from ${sessions} transcripts, one session each.`,
    "",
    "| Skill | Sessions | Of | Invocations | File loads |",
    "|---|---|---|---|---|",
    ...Object.entries(skills).map(([n, c]) => `| ${n} | ${c.sessions} | ${sessions} | ${c.invocations} | ${c.loads} |`),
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
  const reach = sessionReach(paths, skillNames(skillsDir));
  process.stdout.write(`${json ? JSON.stringify(reach, null, 2) : renderReach(reach)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
