#!/usr/bin/env node
// Check the normal-lane draft before posting the verdict.
import { readSync } from "node:fs";
import { CAP, canonical } from "../../coordinate/scripts/insights-land.mjs";
import { parseLine } from "../../coordinate/scripts/insights-record.mjs";

const MAX_BYTES = 64 * 1024;
const CATEGORIES = ["regression", "bypass", "ac-without-test", "weakened-test", "broken-check"];
const KINDS = ["must fix", "nice to have", "mandatory stop"];
const TEXT_FIELDS = ["location", "expected", "actual", "evidence"];
const NONPRINTING = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const VISIBLE = /[[\p{L}\p{N}\p{P}\p{S}]--[\p{Default_Ignorable_Code_Point}\u2800]]/v;
const FENCE = /^([ \t]*)(`{3,}|~{3,})([^\r\n]*)$/;
const QUOTE = /^(?:[ \t]*>)+/;
const RAW_HTML_TAG = /^ {0,3}<(pre|script|style|textarea)(?=[ \t>]|$)/i;
const HTML_BLOCK_ENDS = [
  [/^ {0,3}<\?/, /\?>/],
  [/^ {0,3}<![a-z]/i, />/],
  [/^ {0,3}<!\[CDATA\[/, /\]\]>/],
  [/^ {0,3}<\/?[a-z][a-z0-9-]*(?=[ \t/>]|$)/i, /^[ \t]*$/],
];
const INSIGHTS_COMMENT = /<!-- onrails-insights [^\r\n]*? -->/g;

function readDraft() {
  const buffer = Buffer.allocUnsafe(MAX_BYTES + 1);
  let size = 0;
  while (size < buffer.length) {
    const bytes = readSync(0, buffer, size, buffer.length - size);
    if (bytes === 0) break;
    size += bytes;
  }
  if (size > MAX_BYTES) throw new Error(`draft exceeds ${MAX_BYTES} bytes`);
  try {
    // Keep a BOM visible to the first-line check, as it is to harvest.
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, size));
  } catch (error) {
    throw new Error("draft is not valid UTF-8", { cause: error });
  }
}

function htmlBlockEnd(line) {
  const rawTag = RAW_HTML_TAG.exec(line);
  if (rawTag) return new RegExp(`</${rawTag[1]}>`, "i");
  return HTML_BLOCK_ENDS.find(([opening]) => opening.test(line))?.[1];
}

function findingsBlock(lines) {
  let fence;
  let inComment = false;
  let htmlEnd;
  let start;
  let block;
  for (const [index, line] of lines.entries()) {
    if (!fence && !inComment) htmlEnd ??= htmlBlockEnd(line);
    if (htmlEnd) {
      if (htmlEnd.test(line)) htmlEnd = undefined;
      continue;
    }
    const quote = QUOTE.exec(line);
    const match = FENCE.exec(quote ? line.slice(quote[0].length) : line);
    if (inComment || (!fence && !match)) {
      for (const [marker] of line.matchAll(/<!--|-->/g)) inComment = marker === "<!--";
      continue;
    }
    if (!match) continue;
    const [, indent, marker, info] = match;
    const top = !quote && /^ {0,3}$/.test(indent);
    const findings = /^[ \t]*findings[ \t]*$/.test(info);
    if (findings && (quote || indent || fence)) {
      throw new Error("use a top-level findings block starting at column 0 outside quotes and other fences");
    }
    if (!top) continue;
    if (fence) {
      if (marker[0] !== fence[0] || marker.length < fence.length || !/^[ \t]*$/.test(info)) continue;
      if (start !== undefined) block = { json: lines.slice(start, index).join("\n"), start, end: index };
      start = undefined;
      fence = undefined;
    } else if (marker[0] === "~" || !info.includes("`")) {
      fence = marker;
      if (findings) {
        if (block !== undefined) throw new Error("draft must have exactly one findings block");
        start = index + 1;
      }
    }
  }
  if (start !== undefined) throw new Error("findings block needs a matching closing fence");
  if (block === undefined) throw new Error("a top-level findings block is required");
  return block;
}

const positiveInteger = (value) => Number.isSafeInteger(value) && value > 0;

function checkFinding(finding, index, previous) {
  if (!finding || typeof finding !== "object" || Array.isArray(finding)) {
    throw new Error(`finding ${index + 1}: must be an object`);
  }
  const { number, kind, category, issue } = finding;
  if (!positiveInteger(number) || number <= previous) {
    throw new Error(`finding ${index + 1}: number must be a positive integer greater than the previous number`);
  }
  const problem = (message) => new Error(`finding ${number}: ${message}`);
  if (!KINDS.includes(kind)) throw problem(`kind must be one of ${KINDS.join(", ")}`);

  const keys = ["number", "kind", ...TEXT_FIELDS];
  if (kind === "must fix") {
    keys.push("category");
    if (!CATEGORIES.includes(category)) throw problem(`category must be one of ${CATEGORIES.join(", ")}`);
  }
  if (kind === "nice to have") {
    keys.push("issue");
    if (!positiveInteger(issue)) throw problem("issue must be a positive integer");
  }
  const extra = Object.keys(finding).find((key) => !keys.includes(key));
  if (extra !== undefined) throw problem(`unexpected key ${JSON.stringify(extra)}`);
  for (const field of TEXT_FIELDS) {
    const value = finding[field];
    if (typeof value !== "string" || !VISIBLE.test(value) || NONPRINTING.test(value)) {
      throw problem(`${field} must be visible printable text without control or format characters`);
    }
  }
}

function findingsCounts(block) {
  let findings;
  try {
    findings = JSON.parse(block);
  } catch (error) {
    throw new Error("findings block must contain valid JSON", { cause: error });
  }
  if (!Array.isArray(findings)) throw new Error("findings block must contain a JSON array");
  let previous = 0;
  let must = 0;
  let nice = 0;
  for (const [index, finding] of findings.entries()) {
    checkFinding(finding, index, previous);
    previous = finding.number;
    if (finding.kind === "nice to have") nice += 1;
    else must += 1;
  }
  return { must, nice };
}

function checkReviewFooter(draft, expected) {
  let found = false;
  // Harvest recognises record comments even when they are inline.
  for (const [line] of draft.matchAll(INSIGHTS_COMMENT)) {
    const record = parseLine(line);
    if (!record) throw new Error("generated insights footer is invalid");
    // Historical board records can omit the fields of a review verdict.
    if (record.kind !== "review" || record.source === "board") continue;
    if (Buffer.byteLength(canonical(record)) > CAP) throw new Error(`review footer exceeds ${CAP} bytes as saved by harvest`);
    if (found) throw new Error("draft must have one generated review footer");
    found = true;
    for (const [key, value] of Object.entries(expected)) {
      if (record[key] !== value) throw new Error(`review footer: ${key} must match the draft (expected ${value})`);
    }
  }
  if (!found) throw new Error("a valid generated review footer is required");
}

function main(args) {
  const [shaOption, sha, prOption, prText] = args;
  const pr = Number(prText);
  if (args.length !== 4 || shaOption !== "--sha" || !/^[0-9a-f]{40}$/.test(sha ?? "") ||
      prOption !== "--pr" || !/^[0-9]+$/.test(prText ?? "") || !positiveInteger(pr)) {
    process.stderr.write("usage: check-review.mjs --sha <full head sha> --pr <n> < verdict.md\n");
    return 2;
  }

  const lines = readDraft().split(/\r?\n/);
  const [, result, reviewed] = /^Code review: (approve|request changes) @ ([0-9a-f]{40})[ \t]*$/.exec(lines[0]) ?? [];
  if (reviewed !== sha) throw new Error(`the first Code review: line must name head ${sha}`);
  const block = findingsBlock(lines);
  const counts = findingsCounts(block.json);
  const verdict = result === "approve" ? "pass" : "changes";
  if (verdict === "pass" && counts.must > 0) throw new Error("cannot approve with a blocking finding");
  if (verdict === "changes" && counts.must === 0) throw new Error("request changes requires a blocking finding");
  const outsideFindings = [...lines.slice(0, block.start), ...lines.slice(block.end)].join("\n");
  checkReviewFooter(outsideFindings, { sha, pr, verdict, ...counts });
  process.stdout.write(`Normal-lane verdict checked @ ${sha}\n`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`check-review: ${error.message}\n`);
  process.exitCode = 1;
}
