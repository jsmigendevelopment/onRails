// Style and project-term checks on the text a reader sees (#1112), in prose and figures.
//   node .agents/skills/writing-for-people/scripts/check-prose.mjs [--json] [--project <dir>] <file or folder>...
// Reads Markdown, MDX and SVG files (a folder: every .md, .mdx, .markdown and .svg in it). Rules: no-invisible, term,
// no-dash, no-banned-phrase, long-sentence and reading-grade. Each rule's level and limit comes from the resolved
// voice's [checks] table (resolve-voice.mjs --json); the term list from the project's docs/terms.toml.
// Prints "<file>:<line> <rule>: <found> -> <fix>" per finding, or with --json an array of
// { file, line, rule, level, found, fix }. Exit 1 when a finding blocks, 2 on a usage or settings error, else 0.
// Dependency-free, Node 22+.
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigError, loadChecks, loadTerms } from "./prose-config.mjs";
import { extractBlocks } from "./prose-extract.mjs";
import { banned, dash, invisible, longSentence, printable, readingGrade, term } from "./prose-rules.mjs";
import { findProject } from "./resolve-voice.mjs";

const USAGE = "Usage: check-prose.mjs [--json] [--project <dir>] <file or folder>...";
const TEXT_FILES = /\.(?:md|mdx|markdown|svg)$/i;
const TERMS = join("docs", "terms.toml");

function parseArgs(argv) {
  const args = { json: false, project: ".", paths: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--json") args.json = true;
    else if (argv[i] === "--project" && i + 1 < argv.length) args.project = argv[++i];
    else if (argv[i].startsWith("--")) throw new ConfigError(`unknown option ${argv[i]}`);
    else args.paths.push(argv[i]);
  }
  if (args.paths.length === 0) throw new ConfigError("name at least one file or folder");
  return args;
}

// The files to read: each named file, and the text files in each named folder, in a stable order.
function expand(paths) {
  const files = [];
  for (const path of paths) {
    let stat;
    try {
      stat = statSync(path);
    } catch (error) {
      throw new ConfigError(`${path}: ${error.code === "ENOENT" ? "no such file or folder" : error.code ?? error.message}`);
    }
    if (!stat.isDirectory()) files.push(path);
    else files.push(...readdirSync(path, { recursive: true }).map(String).filter((f) => TEXT_FILES.test(f)).sort().map((f) => join(path, f)));
  }
  return files;
}

// The project's term list, or an "incomplete" finding when it has none. Off: no list and no finding.
function termList(projectDir, level) {
  if (level === "off") return { terms: [], findings: [] };
  let root;
  try {
    root = findProject(realpathSync(projectDir)) ?? projectDir;
  } catch (error) {
    throw new ConfigError(`${projectDir}: could not open the project folder (${error.code ?? error.message})`);
  }
  const terms = loadTerms(join(root, TERMS), TERMS.replace(/\\/g, "/"));
  if (terms !== null) return { terms, findings: [] };
  const fix = 'add docs/terms.toml with [[term]] entries (use = "issue", avoid = ["ticket"])';
  return { terms: [], findings: [{ file: "docs/terms.toml", line: null, rule: "term", level: "incomplete", found: "no term list", fix }] };
}

// A rule's findings on the blocks, then on the joined reading of an SVG block whose tspans may kern a word (#1146).
// A word found only there is reported too; one found in both readings, once.
function bothReadings(blocks, rule) {
  const out = rule(blocks);
  const seen = new Set(out.map((f) => `${f.line}\0${f.found}`));
  for (const f of rule(blocks.filter((b) => b.joined).map((b) => ({ ...b, text: b.joined })))) {
    if (!seen.has(`${f.line}\0${f.found}`)) out.push(f);
    seen.add(`${f.line}\0${f.found}`);
  }
  return out;
}

/** Every finding for the files, with the checks and the term list given. */
export function checkFiles(files, { levels, gradeMax, sentenceWords, banned: phrases }, terms, read = (f) => readFileSync(f, "utf8")) {
  const out = [];
  const on = (rule) => levels[rule] !== "off";
  for (const file of files) {
    const raw = read(file).replace(/\r\n?/g, "\n");
    const blocks = extractBlocks(file, raw);
    const found = [
      ...(on("no-invisible") ? invisible(file, raw, levels["no-invisible"]) : []),
      ...(on("term") ? bothReadings(blocks, (b) => term(b, terms, levels.term)) : []),
      ...(on("no-banned-phrase") ? bothReadings(blocks, (b) => banned(b, phrases, levels["no-banned-phrase"])) : []),
      ...(on("no-dash") ? dash(blocks, levels["no-dash"]) : []),
      ...(on("long-sentence") ? longSentence(blocks, sentenceWords, levels["long-sentence"]) : []),
      ...(on("reading-grade") ? readingGrade(blocks, gradeMax, levels["reading-grade"]) : []),
    ];
    out.push(...found.sort((a, b) => a.line - b.line));
  }
  return out;
}

/** One finding as a line. A term reads "ticket" -> "issue"; a level other than block is named before the finding. */
export function formatFinding(f) {
  const where = f.line === null ? f.file : `${f.file}:${f.line}`;
  const level = f.level === "block" ? "" : `${f.level}: `;
  const body = ["term", "no-banned-phrase"].includes(f.rule) && f.level !== "incomplete" ? `"${f.found}" -> "${f.fix}"` : `${f.found} -> ${f.fix}`;
  return `${where} ${f.rule}: ${level}${body}`;
}

function main(argv) {
  const args = parseArgs(argv);
  const checks = loadChecks(args.project);
  for (const w of checks.warnings) console.error(w);
  const list = termList(args.project, checks.levels.term);
  // A file name, a sentence or a listed term can hold a control or bidi character: each is shown as a code point.
  const safe = (f) => ({ ...f, file: printable(f.file), found: printable(f.found), fix: printable(f.fix) });
  const findings = [...list.findings, ...checkFiles(expand(args.paths), checks, list.terms)].map(safe);
  if (args.json) console.log(JSON.stringify(findings, null, 2));
  else for (const f of findings) console.log(formatFinding(f));
  return findings.some((f) => f.level === "block") ? 1 : 0;
}

/** True when node started this file, also through a symlinked file or folder (as in resolve-voice.mjs). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(`check-prose.mjs: ${printable(error.message)}\n${USAGE}`);
    process.exitCode = 2;
  }
}
