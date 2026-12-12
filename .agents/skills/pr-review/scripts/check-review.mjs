#!/usr/bin/env node
// Check the normal-lane draft before posting the verdict.
import { readSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { CAP, canonical } from "../../coordinate/scripts/insights-land.mjs";
import { MODEL_ID, MODEL_NAME, MODEL_SWITCH, checkoutRootAbove, forbidsModelNamesAt, parseLine } from "../../coordinate/scripts/insights-record.mjs";

const MAX_BYTES = 64 * 1024;
const CATEGORIES = ["regression", "bypass", "ac-without-test", "weakened-test", "broken-check"];
const KINDS = ["must fix", "nice to have", "mandatory stop"];
const TEXT_FIELDS = ["location", "expected", "actual", "evidence"];
const NONPRINTING = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const VISIBLE = /[[\p{L}\p{N}\p{P}\p{S}]--[\p{Default_Ignorable_Code_Point}\u2800]]/v;
const FENCE = /^([ \t]*)(`{3,}|~{3,})([^\r\n]*)$/;
const QUOTE = /^(?:[ \t]*>)+/;
const INSIGHTS_COMMENT = /<!-- onrails-insights [^\r\n]*? -->/g;
// Fail closed, without emulating CommonMark: raw HTML could hide or fake part of the review (#1325).
// The only HTML line allowed is a whole-line generated record, which the footer check then parses.
// Anywhere in a line, after inline code is taken out (#1330).
const RAW_HTML = /<(?:\/?[a-z]|!|\?)/i;
// A run of N backticks up to the next run of exactly N. An escaped or unclosed run is not code (fail closed).
const CODE_SPAN = /(?<![\\`])(`+)(?!`).*?(?<!`)\1(?!`)/g;
// Exactly one record on the line: its body can't close the comment, so no HTML can follow it.
const RECORD_LINE = /^<!-- onrails-insights (?:(?!-->)[^\r\n])* -->$/;
// Leading whitespace, quote markers and list markers: a fence or HTML behind them is refused, not parsed.
const CONTAINER = /^(?:\s|>|[-*+]|[0-9]+[.)])*/;
const FENCE_START = /^(?:`{3,}|~{3,})/;
// Indented code (4+ spaces or a tab) is not a fence opener.
const CODE_INDENT = /^(?: {4,}| *\t)[ \t]*$/;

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

// Returns whether the next line may hold code spans: a run left open could close there and shift its pairs.
function checkOutsideFence(line, number, spans) {
  const container = CONTAINER.exec(line)[0];
  const rest = line.slice(container.length);
  if (container && FENCE_START.test(rest) && !CODE_INDENT.test(container)) {
    throw new Error(`line ${number}: start code fences at column 0`);
  }
  const prose = spans ? line.replace(CODE_SPAN, "") : line;
  if (RAW_HTML.test(prose) && !RECORD_LINE.test(line)) {
    throw new Error(`line ${number}: raw HTML is not allowed; reviews are plain Markdown`);
  }
  // A blank line ends the paragraph, and with it any open span.
  return !/\S/.test(line) || (spans && !prose.includes("`"));
}

function findingsBlock(lines) {
  let fence;
  let start;
  let block;
  let spans = true;
  for (const [index, line] of lines.entries()) {
    const quote = QUOTE.exec(line);
    const match = FENCE.exec(quote ? line.slice(quote[0].length) : line);
    // A fence ends the paragraph, so no span stays open across it.
    spans = fence ? true : checkOutsideFence(line, index + 1, spans);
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

/**
 * Whether docs/profile.toml turns the model switch on (#1935), in the checkout the caller works in (CLAUDE_PROJECT_DIR,
 * else the current folder, at any depth) or in the one this checker lives in (#1941): either with it on refuses a model
 * ID or display name (#1940). Found without git: the checker needs no checkout.
 */
function modelForbidden() {
  const roots = [process.env.CLAUDE_PROJECT_DIR || process.cwd(), dirname(fileURLToPath(import.meta.url))]
    .map(checkoutRootAbove).filter((root) => root !== null);
  return [...new Set(roots)].map(forbidsModelNamesAt).some(Boolean);
}

// Names the line, never the ID: the refusal shouldn't carry it on.
function checkModelNames(lines) {
  if (!modelForbidden()) return;
  const index = lines.findIndex((line) => MODEL_ID.test(line));
  if (index >= 0) {
    throw new Error(`line ${index + 1}: holds a model ID, and docs/profile.toml sets ${MODEL_SWITCH}: write unknown instead`);
  }
  const named = lines.findIndex((line) => MODEL_NAME.test(line));
  if (named >= 0) {
    throw new Error(`line ${named + 1}: holds a model display name, and docs/profile.toml sets ${MODEL_SWITCH}: write unknown instead`);
  }
}

function main(args) {
  const [shaOption, sha, prOption, prText] = args;
  const pr = Number(prText);
  if (args.length !== 4 || shaOption !== "--sha" || !/^[0-9a-f]{40}$/.test(sha ?? "") ||
      prOption !== "--pr" || !/^[0-9]+$/.test(prText ?? "") || !positiveInteger(pr)) {
    process.stderr.write("usage: check-review.mjs --sha <full head sha> --pr <n> < verdict.md\n");
    return 2;
  }

  const text = readDraft();
  // GitHub renders a lone CR as a line break, so it could hide a line from this check.
  const lone = /\r(?!\n)/.exec(text);
  if (lone) throw new Error(`line ${text.slice(0, lone.index).split("\n").length}: a lone carriage return is not allowed`);
  const lines = text.split(/\r?\n/);
  checkModelNames(lines);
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
