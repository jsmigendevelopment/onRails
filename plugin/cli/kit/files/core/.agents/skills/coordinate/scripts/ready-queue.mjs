#!/usr/bin/env node
// Count ready issues from the PM's open-issue snapshot on stdin or from local issue files.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const COOLDOWN = 6 * 60 * 60 * 1000;
// A ready issue that is held, blocked, deferred or already being worked can't start, so it isn't ready work (#2443).
const INELIGIBLE = new Set(["on-hold", "needs-human", "status:blocked", "agent-working"]);
const eligible = (names) => names.includes("status:ready")
  && !names.some((name) => INELIGIBLE.has(name) || name.startsWith("deferred:"));
const options = {
  lanes: { type: "string" },
  "last-trigger": { type: "string" },
  local: { type: "boolean" },
  dispatch: { type: "boolean" },
};

function countReady(dispatch) {
  let issues;
  try {
    issues = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    // A JSON parser error can quote issue text.
    throw new Error("Could not read the sweep's open issue list.");
  }
  if (dispatch) {
    if (!Array.isArray(issues?.approved) || !issues.approved.every(Number.isSafeInteger)) {
      throw new Error("Expected the dispatcher's approved issue list.");
    }
    return issues.approved.length;
  }
  if (!Array.isArray(issues) || issues.some((issue) =>
    !Array.isArray(issue?.labels) || issue.labels.some((label) => typeof label?.name !== "string"))) {
    throw new Error("Expected the sweep's open issue list with labels.");
  }
  return issues.filter((issue) => eligible(issue.labels.map(({ name }) => name))).length;
}

function countLocalReady() {
  const directory = join("docs", "issues");
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return 0;
    throw error;
  }
  const issues = entries.filter((entry) => entry.isFile() && /^\d+-.+\.md$/.test(entry.name));
  return issues.filter((entry) => {
    const body = readFileSync(join(directory, entry.name), "utf8");
    // Local mode puts the status under the title and defaults legacy files to ready.
    const [, ...lines] = body.trimStart().split(/\r?\n/);
    const status = lines.find((line) => line.trim())?.match(/^Status:[ \t]*(.*)$/)?.[1];
    return status === undefined || status.split("·", 1)[0].trim() === "ready";
  }).length;
}

function timestamp(value) {
  const millis = Date.parse(value ?? "");
  const iso = Number.isFinite(millis) ? new Date(millis).toISOString() : "";
  if (!iso || (value !== iso && value !== iso.replace(".000Z", "Z"))) {
    throw new Error("Pass the last trigger as an ISO UTC timestamp, or use --last-trigger never for the first sweep.");
  }
  return millis;
}

try {
  const { values } = parseArgs({ options });
  const lanes = Number(values.lanes);
  if (!Number.isSafeInteger(2 * lanes) || !Number.isInteger(lanes) || lanes < 1) {
    throw new Error("Pass the project's configured builder lane count with --lanes.");
  }
  const previous = values["last-trigger"] === "never" ? -Infinity : timestamp(values["last-trigger"]);
  const now = process.env.ONRAILS_NOW ? timestamp(process.env.ONRAILS_NOW) : Date.now();
  const ready = values.local ? countLocalReady() : countReady(values.dispatch);
  const threshold = 2 * lanes;
  let action = "enough";
  if (ready < threshold) action = now - previous < COOLDOWN ? "cooldown" : "request-planning";
  process.stdout.write(JSON.stringify({ ready, threshold, action }) + "\n");
} catch (error) {
  process.stderr.write(`Ready queue unavailable: ${error.message}\n`);
  process.exitCode = 2;
}
