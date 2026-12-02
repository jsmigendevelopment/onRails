#!/usr/bin/env node
// Check the normal-lane draft before it becomes a posted verdict.
import { readSync } from "node:fs";
import { parseLine } from "../../coordinate/scripts/insights-record.mjs";

const MAX_BYTES = 64 * 1024;
const CATEGORIES = ["regression", "claim-bypass", "ac-without-real-test", "weakened-test", "broken-check"];
const STOPS = [
  "critical-finding", "failed-required-guard", "unreadable-hidden-code", "invalid-suspicious-code-allow-review",
  "sandbox-violation", "always-stop-item",
];
const LOCATION = /^(?:AC-[1-9]\d*-[1-9]\d*|[^\r\n]+:[1-9]\d*)$/;
const ISSUE = /(?:^|[\s(])#[1-9]\d*(?=$|[\s),.!?;:])|https:\/\/[^/\s]+\/[^/\s]+\/[^/\s]+\/issues\/[1-9]\d*(?=$|[\s)>,.!?;:#])/;
const NUMBERED = /^ {0,3}(\d{1,9})[.)][ \t]+(.*)$/s;
const FINDING = /^\*\*(must fix|nice to have)(?:\*\*:|:?\*\*(?=[ \t]|$))(.*)$/s;
const EVIDENCE = /^ {0,3}Evidence for (\d{1,9}):[ \t]*$/i;
const FIELD = /^ {0,3}- [ \t]*(Category|Stop|Location|Expected|Actual|Evidence):[ \t]*(.*)$/is;
const INSIGHTS_LINE = /<!-- onrails-insights ([^\r\n]*?) -->/g;
const MARKUP = /<|&(?:[a-z][a-z\d]*|#(?:\d+|x[\da-f]+));/i;
const FORMAT = /\p{Cf}/u;
const PRINTABLE = /[[\p{L}\p{N}\p{P}\p{S}]--\p{Default_Ignorable_Code_Point}]/v;
const CODE_SPAN = /(?<!`)(`+)(?!`)[^\r\n]*?(?<!`)\1(?!`)/g;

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
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size));
  } catch (error) {
    throw new Error("draft is not valid UTF-8", { cause: error });
  }
}

function expandTabs(line) {
  let extra = 0;
  return line.replace(/\t/g, (_, offset) => {
    const width = 4 - (offset + extra) % 4;
    extra += width - 1;
    return " ".repeat(width);
  });
}

// Track Markdown containers so fenced examples cannot supply findings or evidence.
function* draftLines(lines, errors) {
  const containers = [];
  const quote = /^ {0,3}> ?/;
  const item = /^ {0,3}(?:[-+*]|\d{1,9}[.)]) {1,4}(?=\S)/;
  const fenceLine = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/;
  let fence;
  let inComment = false;
  for (const raw of lines) {
    if (inComment) {
      const close = raw.indexOf("-->");
      if (close !== -1) {
        if (raw.slice(close + 3).trim()) errors.push("text after a standalone HTML comment is ambiguous");
        inComment = false;
      }
      continue;
    }
    let content = expandTabs(raw);
    let depth = 0;
    for (const indent of containers) {
      const prefix = indent === 0 ? quote.exec(content)?.[0].length : indent;
      if (prefix === undefined || (indent && content.trim() && !content.startsWith(" ".repeat(prefix)))) break;
      content = content.slice(prefix);
      depth += 1;
    }
    if (fence && depth === containers.length) {
      const [, marker, rest] = fenceLine.exec(content) ?? [];
      if (marker?.[0] === fence[0] && marker.length >= fence.length && !rest.trim()) fence = undefined;
      continue;
    }

    // Leaving a Markdown container also ends its unclosed fence.
    fence = undefined;
    containers.length = depth;
    let prefix;
    while ((prefix = quote.exec(content)?.[0] ?? item.exec(content)?.[0])) {
      containers.push(quote.test(prefix) ? 0 : prefix.length);
      content = content.slice(prefix.length);
    }
    const [, marker, rest] = fenceLine.exec(content) ?? [];
    if (marker && (marker[0] === "~" || !rest.includes("`"))) {
      fence = marker;
      continue;
    }

    // Skip standalone top-level comments as opaque blocks. A comment in a quote, finding or field cannot hide later lines.
    if (depth === 0 && /^ {0,3}<!--/.test(raw)) {
      const close = raw.indexOf("-->");
      inComment = close === -1;
      if (!inComment && raw.slice(close + 3).trim()) errors.push("text after a standalone HTML comment is ambiguous");
      continue;
    }
    yield raw;
  }
  if (inComment) errors.push("unclosed HTML comment in draft");
}

function collectFindings(lines, problem, errors) {
  const findings = new Map();
  const evidence = new Map();
  let current;
  for (const line of draftLines(lines, errors)) {
    const field = current && FIELD.exec(line);
    if (current && /^ {0,3}- /.test(line) && MARKUP.test(line)) {
      const name = field?.[1].toLowerCase() ?? "evidence field";
      problem(current.number, `${name} is required to use plain text without HTML or character references`);
    }
    if (field) {
      const [, label, value] = field;
      const name = label.toLowerCase();
      if (FORMAT.test(value)) problem(current.number, `${name} contains a Unicode format character`);
      if (current.fields.has(name)) problem(current.number, `duplicates the ${name} field`);
      else current.fields.set(name, value.trim());
      continue;
    }

    current = undefined;
    const numbered = NUMBERED.exec(line);
    const heading = EVIDENCE.exec(line);
    if (numbered) {
      const [, digits, text] = numbered;
      const number = Number(digits);
      const finding = FINDING.exec(text);
      if (MARKUP.test(text)) problem(number, "use plain text without HTML or character references");
      if (!finding) problem(number, "invalid finding syntax (use **must fix** or **nice to have**)");
      else if (number === 0) problem(number, "number must be positive");
      else if (findings.has(number)) problem(number, "duplicates a numbered finding");
      else findings.set(number, { severity: finding[1], summary: finding[2] });
    } else if (heading) {
      const number = Number(heading[1]);
      current = { number, fields: new Map() };
      if (number === 0) problem(number, "number must be positive");
      else if (evidence.has(number)) problem(number, "duplicates an evidence heading");
      else evidence.set(number, current.fields);
    }
  }
  return { findings, evidence };
}

function hasVisibleText(value) {
  const text = value
    .replace(CODE_SPAN, (code, delimiter) => PRINTABLE.test(code.slice(delimiter.length, -delimiter.length)) ? "x" : "")
    .replace(/(?<!!)\[\s*\]\([^()]*\)/g, "");
  return PRINTABLE.test(text);
}

function hasFollowUp(summary) {
  const prose = summary.replace(CODE_SPAN, " ");
  // An open code span can continue on the next line. Escaped delimiters can change where a span starts.
  return !prose.includes("`") && !summary.includes("\\`") && ISSUE.test(prose);
}

function mustFixProblems(fields = new Map()) {
  const errors = [];
  const stop = fields.get("stop");
  const category = fields.get("category");
  if (stop !== undefined) {
    if (!STOPS.includes(stop)) errors.push(`stop must be one of ${STOPS.join(", ")}`);
    if (category !== undefined) errors.push("use stop in place of category");
  } else if (!CATEGORIES.includes(category)) {
    errors.push(`category must be one of ${CATEGORIES.join(", ")}`);
  }
  if (!LOCATION.test(fields.get("location") ?? "")) errors.push("location must name a file and line or the missing AC ID");
  for (const name of ["expected", "actual", "evidence"]) {
    if (!hasVisibleText(fields.get(name) ?? "")) errors.push(`${name} is required`);
  }
  return errors;
}

function checkFindings(lines, result, errors) {
  const problem = (number, message) => errors.push(`finding ${number}: ${message}`);
  const { findings, evidence } = collectFindings(lines, problem, errors);
  const proofs = new Map();
  const counts = { must: 0, nice: 0 };
  for (const [number, { severity, summary }] of findings) {
    const fields = evidence.get(number);
    if (severity === "nice to have") {
      counts.nice += 1;
      if (fields?.has("stop")) problem(number, "a mandatory stop must be marked must fix");
      if (!hasFollowUp(summary)) problem(number, "link a follow-up issue outside code spans on the finding");
      continue;
    }

    counts.must += 1;
    if (result === "approve") problem(number, "a must fix requires a request changes verdict");
    if (!fields) {
      problem(number, `missing evidence (add Evidence for ${number}:)`);
      continue;
    }
    const problems = mustFixProblems(fields);
    for (const message of problems) problem(number, message);
    if (problems.length > 0) continue;

    const key = JSON.stringify(["stop", "category", "location", "expected", "actual", "evidence"].map((name) => fields.get(name)));
    if (proofs.has(key)) problem(number, `evidence duplicates finding ${proofs.get(key)}`);
    else proofs.set(key, number);
  }
  for (const number of evidence.keys()) {
    if (!findings.has(number)) problem(number, "evidence has no numbered finding");
  }
  if (result === "request changes" && counts.must === 0) errors.push("request changes requires a must fix");
  return counts;
}

function checkReviewFooter(draft, expected, errors) {
  // Harvest can pick up a record anywhere in the comment, including inside a code fence.
  let hasReview = false;
  for (const [line] of draft.matchAll(INSIGHTS_LINE)) {
    const record = parseLine(line);
    if (!record) {
      errors.push("generated insights footer is invalid");
      continue;
    }
    // Board records use a historical schema that can omit the review fields.
    if (record.kind !== "review" || record.source === "board") continue;
    hasReview = true;
    for (const [field, value] of Object.entries(expected)) {
      if (record[field] !== value) errors.push(`review footer: ${field} must match the draft (expected ${value})`);
    }
  }
  if (!hasReview) errors.push("a valid generated review footer is required");
}

function main(args) {
  const [option, sha] = args;
  if (args.length !== 2 || option !== "--sha" || !/^[0-9a-f]{40}$/.test(sha ?? "")) {
    process.stderr.write("usage: check-review.mjs --sha <full head sha> < verdict.md\n");
    return 2;
  }
  const draft = readDraft();
  const lines = draft.split(/\r?\n/);
  const [, result, reviewed] = /^Code review: (approve|request changes) @ ([0-9a-f]{40})$/.exec(lines[0]) ?? [];
  const errors = [];
  if (reviewed !== sha) errors.push(`the first Code review: line must name head ${sha}`);
  const counts = checkFindings(lines, result, errors);
  if (reviewed) checkReviewFooter(draft, { sha: reviewed, verdict: result === "approve" ? "pass" : "changes", ...counts }, errors);
  if (errors.length) {
    process.stderr.write(`${errors.map((error) => `check-review: ${error}`).join("\n")}\n`);
    return 1;
  }
  process.stdout.write(`Normal-lane verdict checked @ ${sha}\n`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`check-review: ${error.message}\n`);
  process.exitCode = 1;
}
