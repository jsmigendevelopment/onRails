#!/usr/bin/env node
// #3095 slice 2 (M1, docs/lean-core.md): prices the opening excerpt a worker reads with a shell `head` command, beside
// the full-file estimate the same read would cost as a whole-file load. An estimate only: not startup context, not
// billed tokens. Bytes are UTF-8 bytes of the kit file on disk; the excerpt keeps each selected line's own ending.
// Calls come from usage.mjs's log reader. A head read is priced only when the whole shell command is one plain
// `head` with a line count and one kit file: `head <file>` (10 lines), `head -n N`, `-nN`, `-N`, `--lines=N`,
// `--lines N`. Any other form that names a kit file (bytes `-c`, `-n -N`, several files, a pipe, a redirect, quotes
// that don't close, a substitution) is unpriced as unsupported; a kit path missing from the inventory is unpriced as
// unresolved. Command text is parsed, never run. Logs with no priced head read are unmeasured, not a zero.
// Counts only: kit skill names and numbers, never a command, path or log text.
// Read-only: it reads the logs where they lie and the skills folder, writes only to stdout, and uses no network.
//   node scripts/lean/read-head.mjs [--json] [--skills <dir>] <log paths...>
// Example: node scripts/lean/read-head.mjs --json ~/.claude/projects/<project>
// Output (--json): { label, files, status: "measured"|"unmeasured", skills: { <skill>: { headReads, excerptLines,
//   excerptBytes, fullBytes, unpriced } }, totals: { ...the same keys summed }, unpriced: { unsupported, unresolved } }
// Exit 0: report printed (also when unmeasured). Exit 2: bad arguments or a missing log path.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { kitFiles } from "./reference-cost.mjs";
import { callsInLine, skillNames } from "./usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = "usage: read-head.mjs [--json] [--skills <dir>] <log paths...>";
const KEYS = ["headReads", "excerptLines", "excerptBytes", "fullBytes", "unpriced"];
const SHELL_TOOLS = new Set(["Bash", "shell", "shell_command", "exec_command", "local_shell", "command_execution"]);
const DEFAULT_LINES = 10;
// reference-cost.mjs's SKILL_FILE: the skill and the file inside it.
const SKILL_FILE = /(?:^|[\s"'=/])skills\/([A-Za-z0-9_-]+)\/(SKILL\.md|references\/[A-Za-z0-9_./-]+)/g;
const KIT_OPERAND = /(?:^|\/)skills\/([A-Za-z0-9_-]+)\/(SKILL\.md|references\/[A-Za-z0-9_./-]+)$/;
const HEAD_WORD = /(?:^|[\s|;&(`])head(?=\s|$)/;
const SHELL_SYNTAX = /[|;&<>`$(){}\\\n]/;
export const LABEL = "Head-excerpt estimate: bytes of the lines a `head` command selected, beside the full file's bytes. Not startup context, not billed tokens.";

/** Words of a plain command, or undefined when a quote doesn't close or sits inside a word. */
function words(command) {
  const out = [];
  for (const w of command.trim().split(/\s+/)) {
    const q = /^(["'])(.*)\1$/.exec(w);
    if (q && !/["']/.test(q[2])) out.push(q[2]);
    else if (/["']/.test(w)) return undefined;
    else out.push(w);
  }
  return out;
}

/** One `head` command parsed: { lines, file }, or undefined when its form is unsupported. Never runs anything. */
export function parseHead(command) {
  if (SHELL_SYNTAX.test(command)) return undefined;
  const w = words(command);
  if (!w || w[0] !== "head") return undefined;
  let lines = DEFAULT_LINES;
  const files = [];
  let options = true;
  for (let i = 1; i < w.length; i += 1) {
    const a = w[i];
    let m;
    if (!options || !a.startsWith("-") || a === "-") files.push(a);
    else if (a === "--") options = false;
    else if ((a === "-n" || a === "--lines") && /^\d+$/.test(w[i + 1] ?? "")) lines = Number(w[++i]);
    else if ((m = /^(?:-n|--lines=|-)(\d+)$/.exec(a))) lines = Number(m[1]);
    else return undefined;
  }
  return files.length === 1 && KIT_OPERAND.test(files[0]) ? { lines, file: files[0] } : undefined;
}

/** The first `lines` lines of `buf`, each with its own ending: { lines, bytes }. */
export function excerpt(buf, lines) {
  let end = 0;
  let count = 0;
  while (count < lines && end < buf.length) {
    const nl = buf.indexOf(0x0a, end);
    end = nl === -1 ? buf.length : nl + 1;
    count += 1;
  }
  return { lines: count, bytes: end };
}

/** Every skill at zero. */
function emptyRows(names) {
  return Object.fromEntries(names.map((n) => [n, Object.fromEntries(KEYS.map((k) => [k, 0]))]));
}

/** Adds one call's head read, if any, to `report`. Calls that are not a head command on a kit file are left out. */
export function countCall(report, files, dir, call) {
  if (!SHELL_TOOLS.has(call.tool) || typeof call.command !== "string" || !HEAD_WORD.test(call.command)) return;
  const named = [...call.command.matchAll(SKILL_FILE)].find((m) => report.skills[m[1]]);
  if (!named) return; // no kit skill file named: not a skill read
  const head = parseHead(call.command);
  if (!head) {
    report.skills[named[1]].unpriced += 1;
    report.unpriced.unsupported += 1;
    return;
  }
  const [, skill, rel] = KIT_OPERAND.exec(head.file);
  const row = report.skills[skill];
  const key = `${skill}/${rel}`;
  if (!row || !files.has(key)) {
    report.skills[row ? skill : named[1]].unpriced += 1;
    report.unpriced.unresolved += 1;
    return;
  }
  const cut = excerpt(readFileSync(join(dir, key)), head.lines);
  row.headReads += 1;
  row.excerptLines += cut.lines;
  row.excerptBytes += cut.bytes;
  row.fullBytes += files.get(key);
}

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** Head-excerpt costs per kit skill across every log file under `paths`, priced from the skills folder `dir`. */
export function readHead(paths, dir) {
  const names = skillNames(dir);
  const files = kitFiles(dir, names);
  const report = { label: LABEL, files: 0, status: "unmeasured", skills: emptyRows(names), totals: null, unpriced: { unsupported: 0, unresolved: 0 } };
  for (const file of paths.flatMap((p) => logFiles(resolve(p)))) {
    report.files += 1;
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      for (const call of callsInLine(line)) countCall(report, files, dir, call);
    }
  }
  report.totals = Object.fromEntries(KEYS.map((k) => [k, Object.values(report.skills).reduce((t, r) => t + r[k], 0)]));
  if (report.totals.headReads > 0) report.status = "measured";
  return report;
}

/** Plain-text report: kit skill names and numbers only. */
export function format(report) {
  const t = report.totals;
  const u = report.unpriced;
  const head = report.status === "measured"
    ? `Head excerpts: ${t.excerptBytes} bytes in ${t.excerptLines} lines over ${t.headReads} reads; the full files would be ${t.fullBytes} bytes.`
    : `Head excerpts: unmeasured (no priced head read in ${report.files} log files).`;
  const row = (name, r) => `| ${name} | ${r.headReads} | ${r.excerptLines} | ${r.excerptBytes} | ${r.fullBytes} | ${r.unpriced} |`;
  return [
    LABEL,
    head,
    `Unpriced head reads: ${u.unsupported} unsupported form, ${u.unresolved} unresolved file.`,
    "",
    "| Skill | Head reads | Excerpt lines | Excerpt bytes | Full-file bytes | Unpriced |",
    "|---|---|---|---|---|---|",
    ...Object.entries(report.skills).filter(([, r]) => r.headReads || r.unpriced).map(([n, r]) => row(n, r)),
    row("Total", t),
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
  try { report = readHead(paths, skillsDir); } catch (error) {
    process.stderr.write(`read-head: ${error.message}\n`);
    return 2;
  }
  process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : format(report));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
