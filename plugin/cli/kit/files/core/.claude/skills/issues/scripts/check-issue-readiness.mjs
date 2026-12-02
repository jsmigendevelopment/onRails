#!/usr/bin/env node
// Check one issue body from a file or stdin. Exit 1 for missing fields, or 2 for a usage or read error.
import { readFileSync } from "node:fs";
import { plainIssueBody, readAcs } from "./check-gate-acs.mjs";
import { parseAcTags } from "./ac-tags.mjs";

const USAGE = "Usage: node check-issue-readiness.mjs [--strict] [<body-file>|-]";
const WHEN_THEN = /^WHEN[*_`]*\s+\S.*?\s[*_`]*THEN[*_`]*\s+(\S.*)/i;
const SCOPE = /^(?:out[ -]of[ -]scope|not in scope|non-goals?)(?:\s*:\s*(.*))?$/i;
const READINESS = { readiness: true, includeLastLine: true };
const LABELS = ["Callers rely on:", "Boundary:", "Reproduce:"];
const LABEL_START = new RegExp(`^(?:${LABELS.join("|")})`);
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const MARKDOWN_MARKERS = /(?:^|\s)[*_\x60]+(?=\s|$)/g;
const BLOCK_COMMENT = /^ {0,3}<!--/;
const ENTITY = /&(?:[a-z][a-z0-9]*|#(?:\d+|x[0-9a-f]+));/i;

function markupProblem(text) {
  if (text.includes("<!--")) return "an HTML comment";
  if (text.includes("<")) return "a < character";
  if (ENTITY.test(text)) return "an HTML entity";
  return null;
}

function hasVisibleWords(text) {
  const visible = text.replace(MARKDOWN_MARKERS, "").trim().replace(/\p{Default_Ignorable_Code_Point}/gu, "");
  return /[\p{L}\p{N}]/u.test(visible);
}

function fieldProblems(body, strict) {
  const fields = new Map();
  const markup = new Map();
  const lastCommentEnd = body.lastIndexOf("-->");
  let fence = "";
  let insideComment = false;
  let offset = 0;
  // Scan the column-0 field markers in one linear pass.
  // Top-level fences allow up to three leading spaces on either marker.
  for (const line of body.split("\n")) {
    const lineStart = offset;
    offset += line.length + 1;
    const match = insideComment ? null : FENCE.exec(line);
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
    // Only a block comment can enclose a field on a later physical line.
    if (insideComment || (lineStart < lastCommentEnd && BLOCK_COMMENT.test(line))) {
      const hiddenLabel = label ?? LABEL_START.exec(line.replace(/^ {0,3}(?:<!--.*?-->)+/, ""))?.[0];
      if (hiddenLabel) markup.set(hiddenLabel, "an HTML comment");
      insideComment = !line.includes("-->");
    } else if (label) {
      const value = line.slice(label.length);
      const problem = strict ? markupProblem(value) : value.includes("<!--") ? "an HTML comment" : null;
      if (problem) markup.set(label, problem);
      const visible = strict ? hasVisibleWords(value) : Boolean(value.replace(MARKDOWN_MARKERS, "").trim());
      fields.set(label, fields.has(label) ? null : visible);
    }
  }

  const problems = [];
  for (const label of LABELS) {
    if (markup.has(label)) problems.push(`${label} line contains ${markup.get(label)}`);
    if (fields.get(label) === null) problems.push(`Duplicate ${label} line`);
    else if (!fields.get(label)) problems.push(`Missing ${label} line`);
  }
  return problems;
}

function tagProblems(acs, strict) {
  const problems = [];
  let hasNegative = false;
  for (const { id, text, lastLine, explicitAgent, hasComment } of acs) {
    const markup = strict && (hasComment ? "an HTML comment" : markupProblem(text));
    if (markup) {
      problems.push(`${id}: Acceptance check contains ${markup}`);
      continue;
    }
    const tags = parseAcTags(lastLine);
    if (strict && !tags?.tag) {
      problems.push(tags ? `${id}: Unsupported tag list ${tags.list}` : `${id}: Missing tag list`);
    }
    if (strict && explicitAgent && tags?.tag === "auto") {
      problems.push(`${id}: Explicit agent label conflicts with ${tags.list}`);
    }
    if (tags?.tag) {
      const result = WHEN_THEN.exec(text.slice(0, -tags.list.length).trimEnd())?.[1];
      const visible = result && hasVisibleWords(result);
      if (strict && !visible) problems.push(`${id}: Missing visible THEN result`);
      if (tags.negative && visible) hasNegative = true;
    }
  }
  if (!hasNegative) problems.push("Missing negative tag on an acceptance check");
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
  const acs = readAcs(body, { ...READINESS, strict });
  const markers = [...fieldProblems(body, strict), ...tagProblems(acs, strict)];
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
