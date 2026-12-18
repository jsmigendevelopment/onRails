#!/usr/bin/env node
// The retro actions that are due (#2416), read from every dated retro in docs/retros: no network and no model.
// `/back` prints them on every return, a quiet one too. An empty list is one line, so a caller starts no model for it.
//   node retro-actions.mjs due [--dir <repo>] [--now <ISO time>] [--issues <issues.json>]
// Each line: ID, action, its original owner, due, disposition, and its issue state and check result kept apart.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDue, outcome, readList, retroActions } from "./retro-sources.mjs";

const USAGE = "usage: retro-actions.mjs due [--dir <repo>] [--now <ISO time>] [--issues <issues.json>]";

/** The due actions as lines; "no due retro actions" when there are none. */
export function dueLines({ dir, now, issues = [] }) {
  const today = new Date(now).toISOString().slice(0, 10);
  const states = new Map(issues.map((i) => [i.number, String(i.state ?? "").toLowerCase()]));
  const due = retroActions(dir, today).actions.filter((a) => isDue(a, today));
  if (!due.length) return ["no due retro actions"];
  return [`due retro actions: ${due.length}`, ...due.map((a) => `  ${a.id} ${a.action || a.finding} · owner ${a.owner} · due ${a.due || "next run"} · ${a.disposition || "act"} · ${outcome(a, states)} [${a.file}]`)];
}

function parse(argv) {
  if (argv.shift() !== "due") return null;
  const opts = { dir: process.cwd(), now: Date.now() };
  while (argv.length) {
    const [flag, value] = [argv.shift(), argv.shift()];
    if (value === undefined || !["--dir", "--now", "--issues"].includes(flag)) return null;
    opts[flag.slice(2)] = value;
  }
  if (typeof opts.now === "string") opts.now = Date.parse(opts.now);
  return Number.isFinite(opts.now) ? opts : null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parse(process.argv.slice(2));
    if (!opts) throw new Error(USAGE);
    console.log(dueLines({ ...opts, issues: opts.issues ? readList(opts.issues) : [] }).join("\n"));
  } catch (err) {
    // readList's own messages name the path and a line number, never the content.
    console.error(`retro-actions: ${String(err.message).split("\n")[0]}`);
    process.exitCode = 2;
  }
}
