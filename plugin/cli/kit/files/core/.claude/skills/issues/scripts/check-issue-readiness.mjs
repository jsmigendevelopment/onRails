#!/usr/bin/env node
// Check one issue body from a file or stdin. Exit 1 for missing fields, or 2 for a usage or read error.
import { readFileSync } from "node:fs";
import { plainIssueBody, readAcs } from "./check-gate-acs.mjs";

const USAGE = "Usage: node check-issue-readiness.mjs [--strict] [<body-file>|-]";
const WHEN_THEN = /^WHEN[*_`]*\s+\S.*?\s[*_`]*THEN[*_`]*\s+(\S.*)/i;
const SCOPE = /^(?:out[ -]of[ -]scope|not in scope|non-goals?)(?:\s*:\s*(.*))?$/i;
const READINESS = { readiness: true };
const NEGATIVE = /\b(?:not(?!\s+only\b)|never|no|without|none|nothing|cannot|[a-z]+n['’]t)\b/i;
const QUOTED_RESULT = new RegExp([
  "(?<!`)(`+)(?!`).*?(?<!`)\\1(?!`)",
  String.raw`"(?:\\.|[^"\\])*"|“[^”]*”`,
  // An apostrophe within a word can belong to a contraction or a possessive.
  String.raw`(?<![\p{L}\p{N}])'(?:\\.|'(?=[\p{L}\p{N}])|[^'\\])*'(?![\p{L}\p{N}])`,
  String.raw`‘(?:’(?=[\p{L}\p{N}])|[^’])*’(?![\p{L}\p{N}])`,
].join("|"), "gu");
const EDGE_FIELD = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?[*_]*(caller behaviou?r|boundary|reproduction)[*_]*[ \t]*:[*_]*[ \t]*(.*)$/i;

const ISSUE_FIELDS = [
  "caller behaviou?r", "callers rely on", "boundary", "reproduction",
  "goal", "try it", "why", "pyramid", "slice", "role", "pass", "step", "acceptance checks",
  "out[ -]of[ -]scope", "not in scope", "non-goals?", "dependencies", "depends on", "blocks",
  "touches", "modules", "decoupled", "risk flags", "lane", "merged by", "routing",
  "complexity", "size", "override", "priority", "skills", "recipes", "status", "labels", "comments",
];
const ISSUE_FIELD_START = new RegExp(
  "(^|-->)([ \\t]*)(?=[*_`]*(?:" + ISSUE_FIELDS.join("|") + ")[*_`]*[ \\t]*:)", "gim",
);

// Bare fields end a check just as bulleted fields do. Keep the indentation for Markdown code detection.
const endChecksAtFields = (body) => body.replace(ISSUE_FIELD_START, "$1$2- ");

const NESTED_FENCE = /^(?: {4,}[ \t]*| {0,3}\t[ \t]*|[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)+)(?:`{3,}|~{3,})/m;
const MARKDOWN_SPAN = /^(?<prefix>[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)*)(?<fence>`{3,}|~{3,})[^\n]*|<!--[\s\S]*?(?:-->|(?![\s\S]))|(?<!`)(?<ticks>`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\k<ticks>(?!`)/gm;

// The shared Markdown reader handles top-level fences. When there are nested fences, honor
// the opening margin so a deeper example cannot close an outer fence.
function stripFencedExamples(body) {
  if (!NESTED_FENCE.test(body)) return body;

  let result = "";
  let from = 0;
  const spans = new RegExp(MARKDOWN_SPAN);
  for (let span = spans.exec(body); span; span = spans.exec(body)) {
    const { prefix, fence } = span.groups;
    if (!fence) continue;

    const maxIndent = /^ {0,3}$/.test(prefix) ? 3 : prefix.length + 3;
    const closer = new RegExp(`^[ \\t]{0,${maxIndent}}${fence}${fence[0]}*[ \\t]*$`, "gm");
    closer.lastIndex = spans.lastIndex;
    result += body.slice(from, span.index);
    from = closer.test(body) ? closer.lastIndex : body.length;
    spans.lastIndex = from;
  }
  return result + body.slice(from);
}

function edgeFieldNames(body) {
  const labels = new Set();
  for (const line of plainIssueBody(body, READINESS).split("\n")) {
    const field = EDGE_FIELD.exec(line);
    if (field && /[^\s*_`-]/.test(field[2])) {
      labels.add(field[1].toLowerCase().replace("behavior", "behaviour"));
    }
  }
  return labels;
}

function hasNegativeCheck(checks) {
  return checks.some(({ text }) => {
    const result = WHEN_THEN.exec(text)?.[1];
    return result !== undefined && NEGATIVE.test(result.replace(QUOTED_RESULT, " "));
  });
}

function hasScope(body) {
  let inScope = false;
  for (const line of plainIssueBody(body, READINESS).split(/\r?\n/)) {
    const heading = /^\s{0,3}#{1,6}[ \t]+(.*)$/.exec(line);
    const text = (heading ? heading[1].replace(/[ \t]+#+[ \t]*$/, "") : line).trim()
      .replace(/^(?:[-*+]|\d+[.)])(?:\s+|$)/, "").replace(/^\[[ xX]\](?:\s+|$)/, "").replace(/[*_`]/g, "").trim();
    const scope = SCOPE.exec(text);
    if (scope?.[1]?.trim()) return true;
    if (heading || scope) inScope = Boolean(scope);
    else if (inScope && /[^\s-]/.test(text)) return true;
  }
  return false;
}

function main(args) {
  const strict = args.includes("--strict");
  if (strict) args = args.toSpliced(args.indexOf("--strict"), 1);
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

  const missing = [];
  const fieldBody = stripFencedExamples(body);
  const checkBody = endChecksAtFields(fieldBody);
  const checks = readAcs(strict ? checkBody : body, READINESS);
  if (!checks.some((ac) => WHEN_THEN.test(ac.text))) {
    missing.push("Missing acceptance checks. Add AC-<issue>-<n>: WHEN <situation> THEN <result>.");
  }
  if (!hasScope(strict ? fieldBody : body)) missing.push("Missing out-of-scope line. Write what this issue excludes.");

  const fields = edgeFieldNames(fieldBody);
  const edges = [];
  if (!fields.has("caller behaviour")) {
    edges.push(["caller behaviour", "State what callers rely on and what must keep working."]);
  }
  if (!fields.has("boundary")) {
    edges.push(["boundary", "Name the edge case that matters for this change."]);
  }
  const edgeChecks = !strict && checkBody !== body ? readAcs(checkBody, READINESS) : checks;
  if (!hasNegativeCheck(edgeChecks)) {
    edges.push(["negative WHEN/THEN check", "Say what must not happen in the THEN result."]);
  }
  if (!fields.has("reproduction")) {
    edges.push(["reproduction line", "Name the runner, tools, data or access needed, or say 'reproduces anywhere'."]);
  }
  if (strict) missing.push(...edges.map(([name, hint]) => `Missing ${name}. ${hint}`));
  if (missing.length) process.stderr.write(`${missing.join("\n")}\n`);
  if (!strict && edges.length) {
    process.stderr.write(`Warning: Missing ${edges.map(([name]) => name).join(", ")}.\n`);
  }
  return Number(missing.length > 0);
}

process.exitCode = main(process.argv.slice(2));
