#!/usr/bin/env node
// Count ready issues from the PM's open-issue sweep snapshot on stdin.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const COOLDOWN = 6 * 60 * 60 * 1000;
const options = { lanes: { type: "string" }, "last-trigger": { type: "string" } };

function countReady() {
  let issues;
  try {
    issues = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    // A JSON parser error can quote issue text.
    throw new Error("Could not read the sweep's open issue list.");
  }
  if (!Array.isArray(issues) || issues.some((issue) =>
    !Array.isArray(issue?.labels) || issue.labels.some((label) => typeof label?.name !== "string"))) {
    throw new Error("Expected the sweep's open issue list with labels.");
  }
  return issues.filter((issue) => issue.labels.some(({ name }) => name === "status:ready")).length;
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
  const ready = countReady();
  const threshold = 2 * lanes;
  let action = "enough";
  if (ready < threshold) action = now - previous < COOLDOWN ? "cooldown" : "request-planning";
  process.stdout.write(JSON.stringify({ ready, threshold, action }) + "\n");
} catch (error) {
  process.stderr.write(`Ready queue unavailable: ${error.message}\n`);
  process.exitCode = 2;
}
