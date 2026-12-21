#!/usr/bin/env node
// #3097 slice 5 (M1, docs/lean-core.md): what the same skill costs to read in each role's sessions (builder, reviewer).
// The person groups local logs by role explicitly: `--role <name> <paths...>`, repeated, at least two roles. Nothing
// guesses a role from log text. Each log file is one session; a folder is read whole, recursively. A log file named
// under two roles is refused, so no session is counted twice.
// Skill-file reads (a skill's SKILL.md or a file under its references/, by a Read tool call or a shell command naming
// it) come from handoff-first.mjs's readSequence, unchanged: one call naming the same file twice counts one read.
// Each read belongs to the skill whose file it opened and is priced at that file's bytes, from one kit inventory
// (reference-cost.mjs's kitFiles, UTF-8 sizes on disk) shared by every role, so a byte means the same in each.
// Per role and skill: `sessions` is the role's sessions that read the skill at least once, and `perSession` is
// bytes / sessions, rounded to a whole byte. A role's `sessions` is every log in its group (the denominator), and
// `measuredSessions` those with at least one priced read. A kit path with no such file counts as `unresolved`; a read
// of a skill outside the kit counts only under `unpriced`, never named or sized. A role with no priced read is
// unmeasured, never a zero-cost role. Output holds role labels, kit skill names, counts and bytes: no log text, no
// paths, no network. An estimate only: not billed tokens.
//
// Invocation:  node scripts/lean/handoff-role.mjs [--json] [--skills <dir>] --role <name> <paths...> --role <name> <paths...>
// Example:     node scripts/lean/handoff-role.mjs --json --role builder ~/logs/build --role reviewer ~/logs/review
//              one builder session reading build's SKILL.md (1000 B) once, and one reviewer session reading it twice:
//                | build | builder | 1 | 1 | 1000 | 0 | 0 | 1000 | 1000 |
//                | build | reviewer | 1 | 2 | 2000 | 0 | 0 | 2000 | 2000 |
// JSON:        { label, status: "measured"|"unmeasured",
//                roles: { name: { status, sessions, measuredSessions, bytes, perSession, unresolved, unpriced } },
//                skills: { skill: { role: { sessions, entryReads, entryBytes, referenceReads, referenceBytes, bytes,
//                perSession } } } }
// A role's perSession is its bytes / its measuredSessions. Roles keep the order given; skills are sorted by name.
// Exit 0: every role measured. Exit 1: report printed, but at least one role had no priced read (unmeasured).
// Exit 2: bad arguments, fewer than two roles, a log in two roles, or a missing log path.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readSequence } from "./handoff-first.mjs";
import { kitFiles } from "./reference-cost.mjs";
import { skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: handoff-role.mjs [--json] [--skills <dir>] --role <name> <paths...> --role <name> <paths...>";
const ROLE_NAME = /^[a-z][a-z0-9-]{0,31}$/;
const FIELDS = ["sessions", "entryReads", "entryBytes", "referenceReads", "referenceBytes", "bytes", "perSession"];
export const LABEL = "Role estimate: per explicitly grouped role, each skill-file read × the bytes of the file it opened, one kit inventory for every role. Per session divides by the role's sessions that read the skill. Not billed tokens.";

const zero = () => Object.fromEntries(FIELDS.map((f) => [f, 0]));
const per = (bytes, n) => (n ? Math.round(bytes / n) : 0);

/**
 * The report for `groups` ([{ role, sequences }], one read sequence per session), priced with `files`
 * (Map "<skill>/<file>" → bytes) and `kit` (Set of kit skill names). Every role is priced against the same `files`.
 */
export function handoffRole(groups, files, kit) {
  const roles = {};
  const skills = {};
  for (const { role, sequences } of groups) {
    const r = (roles[role] = { status: "unmeasured", sessions: sequences.length, measuredSessions: 0, bytes: 0, perSession: 0, unresolved: 0, unpriced: 0 });
    for (const reads of sequences) {
      const seen = new Set();
      for (const read of reads) {
        if (!kit.has(read.skill)) { r.unpriced += 1; continue; }
        const key = `${read.skill}/${read.file}`;
        if (!files.has(key)) { r.unresolved += 1; continue; }
        const size = files.get(key);
        const row = ((skills[read.skill] ??= {})[role] ??= zero());
        if (!seen.has(read.skill)) { seen.add(read.skill); row.sessions += 1; }
        const [count, bytes] = read.entry ? ["entryReads", "entryBytes"] : ["referenceReads", "referenceBytes"];
        row[count] += 1;
        row[bytes] += size;
        row.bytes += size;
        r.bytes += size;
      }
      if (seen.size) r.measuredSessions += 1;
    }
    r.perSession = per(r.bytes, r.measuredSessions);
    if (r.measuredSessions) r.status = "measured";
  }
  const sorted = {};
  for (const name of Object.keys(skills).sort()) {
    sorted[name] = {};
    for (const { role } of groups) {
      const row = skills[name][role];
      if (!row) continue;
      row.perSession = per(row.bytes, row.sessions);
      sorted[name][role] = row;
    }
  }
  const all = Object.values(roles);
  return {
    label: LABEL,
    status: all.length && all.every((r) => r.status === "measured") ? "measured" : "unmeasured",
    roles,
    skills: sorted,
  };
}

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** Reads each role's session logs ([{ role, paths }]) and prices them against the one kit at `skillsDir`. */
export function handoffRoleLogs(groupPaths, skillsDir) {
  const owner = new Map();
  const groups = groupPaths.map(({ role, paths }) => {
    const sessions = paths.flatMap((p) => logFiles(resolve(p)));
    for (const f of sessions) {
      const real = realpathSync(f);
      if (owner.has(real) && owner.get(real) !== role) throw new Error("a log file is grouped under two roles");
      owner.set(real, role);
    }
    return { role, sequences: [...new Set(sessions.map((f) => realpathSync(f)))].map((f) => readSequence(readFileSync(f, "utf8"))) };
  });
  const names = skillNames(skillsDir);
  return handoffRole(groups, kitFiles(skillsDir, names), new Set(names));
}

/** Plain-text report: role labels, kit skill names, counts and byte sizes only. */
export function format(report) {
  const roleLines = Object.entries(report.roles).map(([n, r]) => r.status === "measured"
    ? `- ${n}: ${r.measuredSessions} of ${r.sessions} sessions read kit skill files, ${r.bytes} bytes, ${r.perSession} per measured session. Not counted: ${r.unresolved} unresolved, ${r.unpriced} outside the kit.`
    : `- ${n}: unmeasured, no priced skill-file read in ${r.sessions} sessions.`);
  const rows = Object.entries(report.skills).flatMap(([s, byRole]) =>
    Object.entries(byRole).map(([role, r]) => `| ${s} | ${role} | ${FIELDS.map((f) => r[f]).join(" | ")} |`));
  return [
    LABEL,
    "Sizes are UTF-8 bytes.",
    "",
    ...roleLines,
    "",
    ...(rows.length ? [
      "| Skill | Role | Sessions | Entry reads | Entry bytes | Reference reads | Reference bytes | Bytes | Per session |",
      "|---|---|---|---|---|---|---|---|---|",
      ...rows,
      "",
    ] : []),
  ].join("\n");
}

/** Parses argv into { json, skillsDir, groups: [{ role, paths }] }; throws USAGE on anything else. */
export function parseArgs(argv) {
  let json = false;
  let skillsDir = join(REPO, ".agents/skills");
  const groups = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--json") json = true;
    else if (a === "--skills" && argv[i + 1]) skillsDir = argv[++i];
    else if (a === "--role" && ROLE_NAME.test(argv[i + 1] ?? "")) {
      const role = argv[++i];
      if (groups.some((g) => g.role === role)) throw new Error(USAGE);
      groups.push({ role, paths: [] });
    } else if (a.startsWith("-") || !groups.length) throw new Error(USAGE);
    else groups.at(-1).paths.push(a);
  }
  if (groups.length < 2 || groups.some((g) => !g.paths.length)) throw new Error(USAGE);
  return { json, skillsDir, groups };
}

function main(argv) {
  const { json, skillsDir, groups } = parseArgs(argv);
  const report = handoffRoleLogs(groups, skillsDir);
  process.stdout.write(json ? `${JSON.stringify(report)}\n` : format(report));
  return report.status === "measured" ? 0 : 1;
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
