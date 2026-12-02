#!/usr/bin/env node
// Check one issue body from a file or stdin. Exit 1 for missing fields, or 2 for a usage or read error.
import { readFileSync } from "node:fs";
import { plainIssueBody, readAcs } from "./check-gate-acs.mjs";

const USAGE = "Usage: node check-issue-readiness.mjs [--strict] [<body-file>|-]";
const WHEN_THEN = /^WHEN[*_`]*\s+\S.*?\s[*_`]*THEN[*_`]*\s+\S/i;
const SCOPE = /^(?:out[ -]of[ -]scope|not in scope|non-goals?)(?:\s*:\s*(.*))?$/i;
const READINESS = { readiness: true, includeStartLine: true };
const LABELS = ["Callers rely on:", "Boundary:", "Reproduce:"];
const LABEL_START = new RegExp(`^(?:${LABELS.join("|")})`);
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const AC_LINE = /^- AC-\d+-\d+: WHEN \S.*? THEN \S/;

function hasNegativeTag(line) {
  if (!line.startsWith("- AC-")) return false;
  const text = line.trimEnd();
  if (!text.endsWith(")")) return false;
  const start = text.lastIndexOf("(");
  if (start < 0 || text[start - 1] !== " ") return false;
  const tags = text.slice(start + 1, -1);
  return !tags.includes(")") && tags.split(",").some((tag) => tag.trim() === "negative")
    && AC_LINE.test(text.slice(0, start - 1));
}

function markerProblems(body, acs) {
  const fields = new Map();
  let fence = "";
  // Scan the column-0 field markers in one linear pass.
  // Top-level fences allow up to three leading spaces on either marker.
  for (const line of body.split("\n")) {
    const match = FENCE.exec(line);
    if (match) {
      const [prefix, marker] = match;
      const rest = line.slice(prefix.length);
      if (fence) {
        if (marker[0] === fence[0] && marker.length >= fence.length && /^[ \t]*$/.test(rest)) fence = "";
      } else if (marker[0] === "~" || !rest.includes("`")) {
        fence = marker;
      }
      continue;
    }
    if (fence) continue;

    const label = LABEL_START.exec(line)?.[0];
    if (label) fields.set(label, fields.has(label) ? null : line.slice(label.length).trim());
  }

  const problems = [];
  for (const label of LABELS) {
    if (fields.get(label) === null) problems.push(`Duplicate ${label} line`);
    else if (!fields.get(label)) problems.push(`Missing ${label} line`);
  }
  if (!acs.some((ac) => hasNegativeTag(ac.startLine))) problems.push("Missing negative tag on an acceptance check");
  return problems;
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

  // Both modes use the shared AC reader and incur its existing Markdown parsing cost.
  const acs = readAcs(body, READINESS);
  const markers = markerProblems(body, acs);
  if (strict) {
    if (markers.length) process.stderr.write(`${markers.join(".\n")}.\n`);
    return Number(markers.length > 0);
  }

  const missing = [];
  if (!acs.some((ac) => WHEN_THEN.test(ac.text))) {
    missing.push("Missing acceptance checks. Add AC-<issue>-<n>: WHEN <situation> THEN <result>.");
  }
  if (!hasScope(body)) missing.push("Missing out-of-scope line. Write what this issue excludes.");
  if (missing.length) process.stderr.write(`${missing.join("\n")}\n`);
  if (markers.length) process.stderr.write(`Warning: ${markers.join(", ")}.\n`);
  return Number(missing.length > 0);
}

process.exitCode = main(process.argv.slice(2));
