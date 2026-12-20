#!/usr/bin/env node
// Check one issue body from a file or stdin. Exit 1 for missing fields, a decision that isn't made and sourced (#1507),
// an AC ID used twice (#2080), an `auto` check with no "catches:" note or no "Keeps working:" line (#2318), or 2 for a usage or read error. Proof and numbering problems are warnings on stdout (exit 0). A `docs/` or `dossier:` source must be a file in the checkout this runs from.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { plainIssueBody, readAcs } from "./check-gate-acs.mjs";

const USAGE = "Usage: node check-issue-readiness.mjs [<body-file>|-]";
const WHEN_THEN = /^WHEN[*_`]*\s+\S.*?\s[*_`]*THEN[*_`]*\s+\S/is;
const SCOPE = /^(?:out[ -]of[ -]scope|not in scope|non-goals?)(?:\s*:\s*(.*))?$/i;
const READINESS = { readiness: true };
const HEADING = /^\s{0,3}#{1,6}[ \t]+(.*)$/;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?(.*\S)/;
const OPEN = /\s·\s*open\s*$/i;
const SOURCE = /\s·\s*source:(.*)$/i;
const SOURCE_HELP = "Cite docs/<path>, library:<path> or dossier:docs/research/<file>.md.";

function hasScope(body) {
  let inScope = false;
  for (const line of plainIssueBody(body, READINESS).split(/\r?\n/)) {
    const heading = HEADING.exec(line);
    const text = (heading ? heading[1].replace(/[ \t]+#+[ \t]*$/, "") : line).trim()
      .replace(/^(?:[-*+]|\d+[.)])(?:\s+|$)/, "").replace(/^\[[ xX]\](?:\s+|$)/, "").replace(/[*_`]/g, "").trim();
    const scope = SCOPE.exec(text);
    if (scope?.[1]?.trim()) return true;
    if (heading || scope) inScope = Boolean(scope);
    else if (inScope && /[^\s-]/.test(text)) return true;
  }
  return false;
}

// The list items under every `Decisions` heading, up to the next heading. Other text in the section is ignored.
function decisionLines(body) {
  const items = [];
  let inDecisions = false;
  for (const line of plainIssueBody(body, READINESS).split(/\r?\n/)) {
    const heading = HEADING.exec(line);
    if (heading) inDecisions = /^decisions$/i.test(heading[1].replace(/[ \t]+#+[ \t]*$/, "").replace(/[*_`]/g, "").trim());
    const item = inDecisions && !heading && LIST_ITEM.exec(line);
    if (item) items.push(item[1].trim());
  }
  return items;
}

// A repo path that stays inside docs/: no `..` segment, no backslash, no leading slash.
const docsPath = (path) => /^docs\/[^/]/.test(path) && !path.includes("\\") && !path.split("/").includes("..");

function isFile(path) {
  try {
    return Boolean(statSync(resolve(process.cwd(), path), { throwIfNoEntry: false })?.isFile());
  } catch {
    return false; // A path through a file (ENOTDIR) or an unreadable folder isn't a source this checkout has.
  }
}

// What is wrong with one decision line, as the message to print, or null when it is made and sourced.
function decisionProblem(line, sourceExists) {
  const decision = line.split(/\s+·/)[0];
  if (OPEN.test(line)) return `Open decision: "${decision}". Make it and cite its source (docs/, library: or dossier:).`;
  const source = SOURCE.exec(line)?.[1].trim().replace(/^`+|`+$/g, "").trim();
  if (!source) return `Decision without a source: "${decision}". Add " · source: " and a docs/, library: or dossier: path.`;
  if (/^library:\s*\S/i.test(source)) return null;
  const dossier = /^dossier:(.*)$/i.exec(source)?.[1];
  const path = dossier ?? source;
  const known = docsPath(path) && (dossier === undefined || /^docs\/research\/.+\.md$/.test(path));
  if (!known) return `Unknown decision source: "${decision}" cites "${source}". ${SOURCE_HELP}`;
  if (sourceExists(path)) return null;
  return `Decision source not found: "${decision}" cites ${path}, which this checkout doesn't have. Commit the file or fix the path.`;
}

/** Readiness errors for open, unsourced or unverified decisions. */
export function decisionProblems(body, sourceExists = isFile) {
  return decisionLines(body).map((line) => decisionProblem(line, sourceExists)).filter(Boolean);
}

// Proof rule (#2080): an `auto` check names the test that proves it and the wrong build that test catches.
const PROOF = /\nProof[ \t]*[—–:-][ \t]*/i;
const ONLY_EXISTING = /^[\s"'`*_]*(?:all\s+|the\s+|every\s+)*(?:existing|current|old)\s+tests?\s+(?:still\s+|continue\s+to\s+)?(?:pass|passes|green|are\s+green|stay\s+green|stays\s+green)\W*$/i;

// #2318: an `auto` check names the wrong build it would catch, outside code spans, so a quoted marker never counts.
const CATCHES = /(?<![\p{L}\p{N}])catches:[ \t]*[^\s*_]/iu;
const CODE_SPAN = /(`+)[\s\S]*?\1/g;
// #2318: one existing caller that must keep working, on its own line with text after the label (bold or listed is fine).
const KEEPS_WORKING = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?[*_]*keeps[ \t]+working[*_]*[ \t]*:[*_]*[ \t]*[^\s*_]/im;

// A double quote after a number can be an inch mark, and a single quote within a word can be an apostrophe.
const QUOTED_OR_THEN = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|(?<!\p{N})"(?:\\.|[^"\\])*"|“[^”]*”|‘(?:[^’]|’(?=[\p{L}\p{N}]))*’(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])'(?:\\.|[^'\\]|'(?=[\p{L}\p{N}]))*'(?![\p{L}\p{N}])|(?<then>\bTHEN\b)/giu;

// The problems in the numbering and proofs of the checks: { errors, warnings }, each a line to print.
function proofProblems(acs) {
  const errors = [];
  const warnings = [];
  const seen = new Set();
  const numbers = new Map();
  for (const ac of acs) {
    if (seen.has(ac.id)) errors.push(`Repeated check ID: ${ac.id}. Number each check once.`);
    seen.add(ac.id);
    const parts = /^(AC-.+)-(\d+)$/.exec(ac.id);
    if (parts) numbers.set(parts[1], [...(numbers.get(parts[1]) ?? []), Number(parts[2])]);
    const [claim, ...proof] = ac.text.split(PROOF);
    // Skip quoted mentions of THEN and keep the original wording of the result.
    const delimiter = claim.matchAll(QUOTED_OR_THEN).find((match) => match.groups.then);
    const then = delimiter ? claim.slice(delimiter.index + delimiter[0].length) : "";
    if (ac.tag === "auto" && !CATCHES.test(ac.text.replace(CODE_SPAN, ""))) errors.push(`No catches note: ${ac.id} names no wrong build. End its Proof line with "catches: <the wrong build its test fails on>".`);
    if (ac.tag === "auto" && !proof.some((part) => /^\S/.test(part))) warnings.push(`${ac.id} has no "Proof —" line. Name the test that proves it and a wrong build it would catch.`);
    if (ONLY_EXISTING.test(then)) warnings.push(`${ac.id} only says existing tests pass. Name the behaviour that must stay the same.`);
  }
  for (const [prefix, list] of numbers) {
    const missing = list.filter((n, i) => n !== i + 1 && !list.slice(0, i).includes(n));
    if (missing.length && new Set(list).size === list.length) warnings.push(`${prefix}-<n> numbers skip or start late: ${list.join(", ")}. Number checks 1, 2, 3 without gaps.`);
  }
  return { errors, warnings };
}

// #3206: an issue built as several pull requests has one `### Slice <k>: <title>` section per slice, each with a
// `Fence:` line. Paths are read as overlap.mjs reads a Modules line, so the two checks agree on what a slice writes.
const SLICE = /^\s{0,3}(#{1,6})[ \t]+slice[ \t]+(\d+)\b[ \t]*[:.—–-]?[ \t]*(.*?)[ \t#]*$/i;
const LEVEL = /^\s{0,3}(#{1,6})[ \t]/;
const FENCE = /^\s*(?:[-*+][ \t]+)?[*_]*fence[*_]*[ \t]*:[*_]*(.*)$/i;
const MODULES = /^\s*(?:[-*]\s+)?(?:\*\*)?modules(?: touched)?(?:\*\*)?\s*:\s*(?:\*\*)?(.*)$/i;
const pathList = (text) => text.replace(/<!--.*?-->/g, "").replace(/\([^)]*\)/g, "").split(/[,;]/)
  .map((p) => p.replace(/[`*]/g, "").replace(/(?:^|\s+)(?:and\s+)?(?:its\s+|the\s+)?synced copies$/i, "").trim()
    .replace(/\.$/, "").replace(/^\.\//, "").replace(/\/+$/, ""))
  .filter(Boolean);
const covers = (m, p) => `/${p.toLowerCase()}/`.includes(`/${m.toLowerCase()}/`);

// Each slice section: { name, text, fence }, fence null when the section has no Fence line.
function sliceSections(lines) {
  const sections = [];
  let current = null;
  for (const line of lines) {
    const level = LEVEL.exec(line)?.[1].length;
    if (current && level && level <= current.level) current = null;
    const slice = SLICE.exec(line);
    if (slice) sections.push((current = { level: slice[1].length, name: `Slice ${slice[2]}${slice[3] ? ` (${slice[3]})` : ""}`, text: "", fence: null }));
    else if (current) {
      current.text += `${line}\n`;
      const fence = FENCE.exec(line);
      if (fence && !current.fence) current.fence = pathList(fence[1]);
    }
  }
  return sections;
}

/** Problems with the slice sections (#3206): { errors, warnings }, both empty for an issue with none. */
export function sliceProblems(body) {
  const lines = plainIssueBody(body, READINESS).split(/\r?\n/);
  const sections = sliceSections(lines);
  const errors = [];
  const warnings = [];
  if (!sections.length) return { errors, warnings };
  const line = lines.map((l) => MODULES.exec(l)).find(Boolean);
  const modules = line ? pathList(line[1]) : [];
  if (!modules.length) errors.push("Slices without a Modules line: list every file any slice writes on it.");
  for (const { name, text, fence } of sections) {
    const acs = readAcs(text, { ...READINESS, preserveLines: true }).filter((ac) => WHEN_THEN.test(ac.text));
    if (!acs.length) errors.push(`${name} has no acceptance check of its own. Give it a WHEN/THEN check with a Proof line; never borrow another slice's.`);
    else if (acs.some((ac) => ac.tag === "auto") && !acs.some((ac) => ac.text.split(PROOF).slice(1).some((part) => /^\S/.test(part)))) {
      errors.push(`${name} has no Proof line of its own. Name the test that proves its check; never borrow another slice's.`);
    }
    if (!fence) warnings.push(`${name} has no Fence line. Name the files it writes, each on the Modules line.`);
    for (const path of modules.length ? fence ?? [] : []) {
      if (!modules.some((m) => covers(m, path))) errors.push(`${name} writes ${path}, which the Modules line doesn't list. Add it there.`);
    }
  }
  return { errors, warnings };
}

// Only simple topic names can map to a file in the installed reference directory.
function referenceProblems(body) {
  const lines = plainIssueBody(body, READINESS).split(/\r?\n/);
  const problems = [];
  for (const line of lines) {
    const field = /^\s*(?:[-*+]\s+)?(?:\*\*Docs:\*\*|Docs:)\s*(.*?)\s*$/i.exec(line);
    if (!field?.[1]) continue;
    for (const entry of field[1].split(",")) {
      const name = entry.trim().replace(/^`([a-z0-9-]+)`$/, "$1");
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) ||
          !statSync(new URL(`../../../docs/${name}/README.md`, import.meta.url), { throwIfNoEntry: false })?.isFile()) {
        problems.push(`Unknown Docs reference: ${JSON.stringify(name)}. See .agents/docs/README.md.`);
      }
    }
  }
  return problems;
}

function main(args) {
  if (args.length === 1 && args[0] === "--help") {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (args.length > 1) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }

  let body;
  try {
    body = readFileSync(args.length && args[0] !== "-" ? args[0] : 0, "utf8").replaceAll("\r\n", "\n");
  } catch (error) {
    process.stderr.write(`check-issue-readiness: could not read the issue body (${error.code}).\n`);
    return 2;
  }

  const missing = referenceProblems(body);
  const acs = readAcs(body, { ...READINESS, preserveLines: true });
  if (!acs.some((ac) => WHEN_THEN.test(ac.text))) {
    missing.push("Missing acceptance checks. Add AC-<issue>-<n>: WHEN <situation> THEN <result>.");
  }
  const { errors, warnings } = proofProblems(acs);
  const slices = sliceProblems(body);
  missing.push(...errors, ...slices.errors);
  warnings.push(...slices.warnings);
  if (!hasScope(body)) missing.push("Missing out-of-scope line. Write what this issue excludes.");
  if (!KEEPS_WORKING.test(plainIssueBody(body, READINESS))) missing.push(`Missing keeps-working line: add "Keeps working: <one existing caller that must still work>".`);
  missing.push(...decisionProblems(body));
  if (warnings.length) process.stdout.write(`${warnings.map((w) => `warning: ${w}`).join("\n")}\n`);
  if (missing.length) process.stderr.write(`${missing.join("\n")}\n`);
  return Number(missing.length > 0);
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
