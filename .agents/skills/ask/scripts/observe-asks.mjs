#!/usr/bin/env node
// #2109: replay a needs-human snapshot without turning labels into requests or permission.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const routes = {
  channel: ["extract", "Extract the individual questions still open in the thread."],
  identity: ["separate", "Separate identity hardening from restart permission."],
  needsMachine: ["route", "Find a qualified machine first. Escalate only if the capability is unavailable."],
  privileged: ["setup", "Prepare one setup session for the outstanding privileged steps."],
  crossApp: ["integrate", "Recheck the infrastructure and verify one live result across both apps."],
  protectedChange: ["recommend", "Prepare a separate recommendation, check existing authority and batch the remaining rulings."],
};
const facts = new Set([...Object.keys(routes), "held", "answered", "restartCovered"]);

/** @param {Record<string, unknown> & {item: string}} row */
function triage(row) {
  const { item } = row;
  for (const [key, value] of Object.entries(row)) {
    if (key !== "item" && (!facts.has(key) || typeof value !== "boolean")) throw new Error("Invalid fact");
  }
  if (row.restartCovered && !row.identity) throw new Error("Restart evidence requires an identity item");
  if (row.held) return { item, disposition: "hold", nextAction: "Keep the work paused until the hold changes." };
  if (row.answered) return { item, disposition: "verify", nextAction: "Verify who gave the reply and whether it was applied." };
  const matches = Object.entries(routes).filter(([key]) => row[key]);
  if (matches.length !== 1) throw new Error("Expected one routing fact");
  const [disposition, action] = matches[0][1];
  const nextAction = row.restartCovered ? action + " Unattended start is already covered." : action;
  return { item, disposition, nextAction };
}

/** @param {unknown} items */
export function observe(items) {
  if (!Array.isArray(items)) throw new Error("Expected a snapshot array");
  const seen = new Set();
  return items.map((row) => {
    const item = row?.item;
    if (typeof item !== "string" || !item.trim() || seen.has(item)) throw new Error("Expected a unique item");
    seen.add(item);
    return triage(row);
  });
}

function isMainModule() {
  try {
    return process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // A REPL or a loader can supply a non-file entry point.
  }
}

if (isMainModule()) {
  try {
    if (process.argv.length !== 3 || process.argv[2] !== "--observe") throw new Error("Observation only");
    const rows = observe(JSON.parse(readFileSync(0, "utf8")));
    process.stdout.write(JSON.stringify(rows) + "\n");
  } catch {
    // Never echo an untrusted snapshot or the parser's input excerpt.
    process.stderr.write("Usage: observe-asks.mjs --observe < snapshot.json (array of unique items with boolean facts)\n");
    process.exitCode = 2;
  }
}
