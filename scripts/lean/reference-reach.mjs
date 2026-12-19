#!/usr/bin/env node
// #2971 slice 3: which sessions needed the instructions moved into references. Per skill, it counts the sessions that
// read only the entry (SKILL.md), the entry and at least one reference, or a reference without the entry. A session
// counts once per skill, however often it reads. "Reached" is session-reach.mjs's own count, which also takes in a
// slash invocation with no file read, so reached minus the three columns is the sessions that only invoked the skill.
// Reuses load-kinds.mjs's entry/reference split and session-reach.mjs's session unit: one transcript file, one session.
// Read-only and offline: reads the transcripts where they lie, writes only to stdout. The report holds kit skill names
// and counts only; a name that is not a kit skill counts under "(other)", and no log text or path reaches the output.
//
//   node scripts/lean/reference-reach.mjs [--json] [--skills <dir>] <transcript paths...>
// Input: Claude Code JSONL transcripts, Codex rollouts or plain loop logs (anything usage.mjs reads); a folder is read
// whole, each file in it one session.
// Output (text):
//   Reference reach from 3 transcripts, one session each. A session counts once per skill.
//   | Skill | Entry only | Entry and reference | Reference only | Reached | Of |
//   | build | 1 | 1 | 1 | 3 | 3 |
// Output (--json): { "sessions": 3, "skills": { "build": { "entryOnly": 1, "both": 1, "referenceOnly": 1, "reached": 3 } } }
// Exit 0: report printed. Exit 2: bad arguments or a missing transcript path.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { callsInLine, skillNames } from "./usage.mjs";
import { countKinds, emptyKinds } from "./load-kinds.mjs";
import { sessionReach } from "./session-reach.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: node scripts/lean/reference-reach.mjs [--json] [--skills <dir>] <transcript paths...>";

// The same session unit as session-reach.mjs: every file under a path, sorted, one session each.
function sessionFiles(path) {
  if (!existsSync(path)) throw new Error("a transcript path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => sessionFiles(join(path, n)));
}

/** Per skill: sessions that read the entry only, the entry and a reference, or a reference only, and the reach. */
export function referenceReach(paths, names) {
  const files = paths.flatMap((p) => sessionFiles(resolve(p)));
  const reach = sessionReach(paths, names);
  const skills = Object.fromEntries(
    Object.keys(emptyKinds(names)).map((n) => [n, { entryOnly: 0, both: 0, referenceOnly: 0, reached: reach.skills[n].sessions }]),
  );
  for (const file of files) {
    const kinds = emptyKinds(names);
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) for (const call of callsInLine(line)) countKinds(kinds, call);
    for (const [name, k] of Object.entries(kinds)) {
      if (k.entry > 0 && k.reference > 0) skills[name].both += 1;
      else if (k.entry > 0) skills[name].entryOnly += 1;
      else if (k.reference > 0) skills[name].referenceOnly += 1;
    }
  }
  return { sessions: files.length, skills };
}

/** The report: kit skill names and counts only. */
export function renderReferenceReach({ sessions, skills }) {
  return [
    `Reference reach from ${sessions} transcripts, one session each. A session counts once per skill.`,
    "",
    "| Skill | Entry only | Entry and reference | Reference only | Reached | Of |",
    "|---|---|---|---|---|---|",
    ...Object.entries(skills).map(([n, c]) => `| ${n} | ${c.entryOnly} | ${c.both} | ${c.referenceOnly} | ${c.reached} | ${sessions} |`),
  ].join("\n");
}

function main(argv) {
  let json = false;
  let skillsDir = join(REPO, ".agents/skills");
  const paths = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--skills" && argv[i + 1]) skillsDir = argv[++i];
    else if (argv[i].startsWith("-")) throw new Error(USAGE);
    else paths.push(argv[i]);
  }
  if (!paths.length) throw new Error(USAGE);
  const report = referenceReach(paths, skillNames(skillsDir));
  process.stdout.write(`${json ? JSON.stringify(report, null, 2) : renderReferenceReach(report)}\n`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`reference-reach: ${e.message}\n`);
    process.exitCode = 2;
  }
}
