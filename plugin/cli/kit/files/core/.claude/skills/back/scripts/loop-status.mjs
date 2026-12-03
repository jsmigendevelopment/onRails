#!/usr/bin/env node
// /back's loop check (#1134). The caller's session tool saves this repo's sessions as a JSON array of
// { role, status } and passes the file's ABSOLUTE path: a shell forgets variables between steps.
//   node loop-status.mjs --sessions <absolute path>   prints `running` or `unknown`, exit 0; exit 2 on bad usage
// `unknown` covers an unreadable or malformed list and a list with no running coordinator: the list can't
// prove a loop is absent, so the caller treats it as "nothing known to be running".
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";

const MAX_BYTES = 1024 * 1024;
const text = (v) => typeof v === "string" && v.trim() !== "";

/** `running` only for a well-formed list that names a running coordinator. */
export function loopStatus(path) {
  try {
    if (!path || !isAbsolute(path)) return "unknown";
    const bytes = readFileSync(path);
    if (bytes.length > MAX_BYTES) return "unknown";
    const sessions = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
    if (!Array.isArray(sessions) || !sessions.every((s) => s && text(s.role) && text(s.status))) return "unknown";
    return sessions.some((s) => s.role === "coordinator" && s.status === "running") ? "running" : "unknown";
  } catch {
    return "unknown";
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--sessions")) {
    console.error("usage: loop-status.mjs --sessions <absolute path>");
    process.exit(2);
  }
  console.log(loopStatus(args[1]));
}
