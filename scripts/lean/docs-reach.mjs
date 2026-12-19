#!/usr/bin/env node
// #3096 slice 5: how many sessions still need a retired skill's guide. A supplied mapping pairs each retired skill with
// the .agents/docs guide that took its content. Per pair, it counts the sessions that opened any file of the guide, the
// guide reads in all, and, separately, the sessions that opened only the skill's index (its SKILL.md) and no guide file.
// One transcript file is one session, as in session-reach.mjs; a session counts once per pair, however often it reads.
// Only file opens count (a Read, or a path in a shell command); a slash invocation opens no file.
// Read-only and offline: reads the transcripts where they lie, writes only to stdout. The report holds the mapped names,
// whose guides must be kit guides, and counts only; no log text or path reaches the output.
//
//   node scripts/lean/docs-reach.mjs [--json] [--docs <dir>] --map <skill>=<guide> [--map ...] <transcript paths...>
// Example:
//   node scripts/lean/docs-reach.mjs --map web-security=web-security ~/.claude/projects/my-app
// Input: Claude Code JSONL transcripts, Codex rollouts or plain loop logs (anything usage.mjs reads); a folder is read
// whole, each file in it one session.
// Output (text):
//   Guide reach from 3 transcripts, one session each. A session counts once per pair.
//   | Retired skill | Guide | Sessions reaching guide | Guide reads | Index only | Of |
//   | web-security | web-security | 2 | 3 | 1 | 3 |
// Output (--json):
//   { "sessions": 3, "pairs": [{ "skill": "web-security", "guide": "web-security", "reached": 2, "reads": 3,
//     "indexOnly": 1 }] }
// Exit 0: report printed. Exit 2: bad arguments, a guide that is not in the docs folder, a missing transcript path, or
// no session to read (an empty input is never a measurement).
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { callsInLine } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: node scripts/lean/docs-reach.mjs [--json] [--docs <dir>] --map <skill>=<guide> [--map ...] <transcript paths...>";
const NAME = /^[A-Za-z0-9_-]+$/;
// A file under a guide folder, and a skill's entry, matched as load-kinds.mjs matches skill files.
const GUIDE_FILE = /(?:^|[\s"'=/])\.agents\/docs\/([A-Za-z0-9_-]+)\/[^\s"']/g;
const INDEX_FILE = /(?:^|[\s"'=/])skills\/([A-Za-z0-9_-]+)\/SKILL\.md/g;

// The same session unit as session-reach.mjs: every file under a path, sorted, one session each.
function sessionFiles(path) {
  if (!existsSync(path)) throw new Error("a transcript path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => sessionFiles(join(path, n)));
}

/** Guide reads by guide name and index reads by skill name in one session's file. */
function sessionReads(file) {
  const guides = {};
  const indexes = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    for (const call of callsInLine(line)) {
      for (const where of [call.file, call.command]) {
        if (!where) continue;
        for (const m of where.matchAll(GUIDE_FILE)) guides[m[1]] = (guides[m[1]] ?? 0) + 1;
        for (const m of where.matchAll(INDEX_FILE)) indexes[m[1]] = (indexes[m[1]] ?? 0) + 1;
      }
    }
  }
  return { guides, indexes };
}

/** Per mapped pair: sessions that reached the guide, guide reads in all, and sessions that opened only the index. */
export function docsReach(paths, pairs) {
  const files = paths.flatMap((p) => sessionFiles(resolve(p)));
  if (!files.length) throw new Error("no session to read: the input holds no transcript file");
  const rows = pairs.map(({ skill, guide }) => ({ skill, guide, reached: 0, reads: 0, indexOnly: 0 }));
  for (const file of files) {
    const { guides, indexes } = sessionReads(file);
    for (const row of rows) {
      const reads = guides[row.guide] ?? 0;
      row.reads += reads;
      if (reads > 0) row.reached += 1;
      else if ((indexes[row.skill] ?? 0) > 0) row.indexOnly += 1;
    }
  }
  return { sessions: files.length, pairs: rows };
}

/** Parses "<skill>=<guide>" pairs; each guide must be a folder in the docs folder. */
export function parsePairs(specs, docsDir) {
  const guides = existsSync(docsDir)
    ? new Set(readdirSync(docsDir).filter((n) => statSync(join(docsDir, n)).isDirectory()))
    : new Set();
  return specs.map((spec) => {
    const [skill, guide, extra] = spec.split("=");
    if (extra !== undefined || !NAME.test(skill ?? "") || !NAME.test(guide ?? "")) throw new Error(USAGE);
    if (!guides.has(guide)) throw new Error("a mapped guide is not in the docs folder");
    return { skill, guide };
  });
}

/** The report: mapped names and counts only. */
export function renderDocsReach({ sessions, pairs }) {
  return [
    `Guide reach from ${sessions} transcripts, one session each. A session counts once per pair.`,
    "",
    "| Retired skill | Guide | Sessions reaching guide | Guide reads | Index only | Of |",
    "|---|---|---|---|---|---|",
    ...pairs.map((p) => `| ${p.skill} | ${p.guide} | ${p.reached} | ${p.reads} | ${p.indexOnly} | ${sessions} |`),
  ].join("\n");
}

function main(argv) {
  let json = false;
  let docsDir = join(REPO, ".agents/docs");
  const specs = [];
  const paths = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--docs" && argv[i + 1]) docsDir = argv[++i];
    else if (argv[i] === "--map" && argv[i + 1]) specs.push(argv[++i]);
    else if (argv[i].startsWith("-")) throw new Error(USAGE);
    else paths.push(argv[i]);
  }
  if (!specs.length || !paths.length) throw new Error(USAGE);
  const report = docsReach(paths, parsePairs(specs, docsDir));
  process.stdout.write(`${json ? JSON.stringify(report, null, 2) : renderDocsReach(report)}\n`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`docs-reach: ${e.message}\n`);
    process.exitCode = 2;
  }
}
