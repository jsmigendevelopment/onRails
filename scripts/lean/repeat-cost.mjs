#!/usr/bin/env node
// #2971 slice 2: splits the estimated cost of full skill-entry reads into first reads (the first SKILL.md read of a skill
// in a session) and repeat reads (every later one in that same session), so a lean cut can tell which one it saves.
// Counts come from session-overlap.mjs; sizes from skill-cost.mjs's entryBytes (installed SKILL.md, UTF-8 bytes on disk).
// A slash command or Skill tool call alone adds no file bytes; reference reads are left out (their own slice prices
// them). An estimate only: not startup context and not billed tokens. Read-only, no network, writes only to stdout.
//
// Invocation:  node scripts/lean/repeat-cost.mjs [--json] [--skills <dir>] <session log paths...>
// Input:       one file per session (Claude Code JSONL, Codex rollouts or events, or plain "$ " loop logs); a folder is
//              read whole, recursively. --skills is the kit inventory: one folder per skill, sized by its SKILL.md.
// Output:      e.g. two sessions reading a 1000-byte build entry three times and once:
//                | Skill | Entry bytes | First reads | Repeat reads | First-read bytes | Repeat bytes | Commands |
//                | build | 1000 | 2 | 2 | 2000 | 2000 | 1 |
//              --json gives { label, sessions, skills: { name: {...} }, total, unpriced }. Only kit skill names and
//              counts appear; a skill outside the kit counts in `unpriced` reads and is never named or sized.
// Exit 0: report printed. Exit 2: bad arguments or a missing log path.
import { realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sessionOverlap } from "./session-overlap.mjs";
import { entryBytes } from "./skill-cost.mjs";
import { skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: repeat-cost.mjs [--json] [--skills <dir>] <session log paths...>";
const OTHER = "(other)";
const FIELDS = ["first", "repeat", "firstBytes", "repeatBytes", "commands"];
export const LABEL = "Entry-read estimate: skill entry-file reads per session × installed entry bytes, first reads apart from repeats. Not startup context, not billed tokens.";

/** Per-skill first and repeat bytes from session-overlap rows and entry sizes; skills outside the kit go to `unpriced`. */
export function repeatCost(overlap, bytes) {
  const skills = {};
  const total = Object.fromEntries(FIELDS.map((f) => [f, 0]));
  const unpriced = { first: 0, repeat: 0 };
  for (const [name, row] of Object.entries(overlap.skills)) {
    if (name === OTHER || !Object.hasOwn(bytes, name)) {
      unpriced.first += row.first;
      unpriced.repeat += row.repeat;
      continue;
    }
    const size = bytes[name];
    const r = { entryBytes: size, first: row.first, repeat: row.repeat, firstBytes: row.first * size, repeatBytes: row.repeat * size, commands: row.commands };
    if (!r.first && !r.repeat && !r.commands) continue;
    skills[name] = r;
    for (const f of FIELDS) total[f] += r[f];
  }
  return { label: LABEL, sessions: overlap.sessions, skills, total, unpriced };
}

/** Plain-text report: kit skill names, counts and byte sizes only. */
export function format(report) {
  const line = (name, r, size) => `| ${name} | ${size} | ${FIELDS.map((f) => r[f]).join(" | ")} |`;
  const u = report.unpriced;
  return [
    LABEL,
    `From ${report.sessions} sessions. Sizes are UTF-8 bytes. A command alone adds no bytes.`,
    "",
    "| Skill | Entry bytes | First reads | Repeat reads | First-read bytes | Repeat bytes | Commands |",
    "|---|---|---|---|---|---|---|",
    ...Object.entries(report.skills).map(([n, r]) => line(n, r, r.entryBytes)),
    line("total", report.total, "-"),
    "",
    `Unpriced entry reads (skill not in the kit): ${u.first} first, ${u.repeat} repeat.`,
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
    else if (argv[i].startsWith("-")) throw new Error(USAGE);
    else paths.push(argv[i]);
  }
  if (!paths.length) throw new Error(USAGE);
  const names = skillNames(skillsDir);
  const report = repeatCost(sessionOverlap(paths, names), entryBytes(skillsDir, names));
  process.stdout.write(json ? `${JSON.stringify(report)}\n` : format(report));
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
