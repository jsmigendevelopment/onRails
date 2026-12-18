#!/usr/bin/env node
// Who decides what (#2390): reads the table in ../references/who-decides.md, the one the PM reads, so the skill and
// the checks never drift. Scripts own structural facts, the PM owns the pipeline, the CTO owns technical choices and
// the owner keeps the commitments.
//   node who-decides.mjs route <kind> [--full]
// prints where a choice of that kind goes. Exit 0: it goes ahead (a script, the PM, or the CTO's default on Full).
// 1: it stops for a CTO question or the owner. 2: a usage error, an unknown kind or an unreadable table.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const TABLE = fileURLToPath(new URL("../references/who-decides.md", import.meta.url));
const ROW = /^\|\s*`([a-z][a-z-]*)`\s*\|\s*(script|PM|CTO|owner)\s*\|/;
const USAGE = "Usage: who-decides.mjs route <kind> [--full]";

/** Map of kind -> who decides it ("script", "PM", "CTO" or "owner"), from the table's text. */
export function readTable(text = readFileSync(TABLE, "utf8")) {
  const kinds = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const m = ROW.exec(line);
    if (m) kinds.set(m[1], m[2]);
  }
  if (!kinds.size) throw new Error("who-decides.md has no rows of kinds");
  return kinds;
}

/** True when the Originator text is the owner's alone: it starts with "person" and has no AI pick in it. */
export const isPerson = (originator) => /^\s*person\b/i.test(originator ?? "") && !/AI pick/i.test(originator);

/** Null when a decision of `kind` (or none), signed by `role` with `originator`, is one that signer may sign; otherwise
 * why not. The owner's own decision may be recorded by either role. */
export function authorityProblem({ kind, role, originator }, kinds = readTable()) {
  const who = kind ? kinds.get(kind) : undefined;
  if (kind && !who) return `its Kind "${kind}" isn't a kind in who-decides.md`;
  if (isPerson(originator)) return null;
  if (who === "owner") return `${kind} is the owner's to decide: its Originator must be person, the owner's own words, not an AI pick`;
  if (who === "CTO" && role !== "CTO") return `${kind} is a CTO kind: it needs a CTO sign-off, not a ${role} one`;
  if (!who && role !== "CTO") return `a ${role} sign-off on an AI pick names a Kind the PM owns (pipeline); architecture, scope, design, security and technology need a CTO`;
  return null;
}

/** Where a choice of `kind` goes: { who, goes, label?, fyi?, next }. `goes` is false when it stops. */
export function route(kind, { full = false } = {}, kinds = readTable()) {
  const who = kinds.get(kind);
  if (!who) throw new Error(`"${kind}" isn't a kind in who-decides.md`);
  if (who === "script") return { who, goes: true, next: "Run the script; its output decides." };
  if (who === "PM") return { who, goes: true, next: "The PM decides it and signs it." };
  if (who === "owner") return { who, goes: false, next: "Stop: ask the owner the smallest question that decides it." };
  if (full) return { who, goes: true, label: "AI pick, not reviewed", fyi: true, next: "The CTO's reversible default goes ahead, with an FYI." };
  return { who, goes: false, next: "Check the library: covered, apply it and cite it; not covered, file a CTO question (cto-question.mjs draft)." };
}

export function main(argv) {
  const [verb, kind, ...rest] = argv;
  if (verb !== "route" || !kind || rest.some((a) => a !== "--full")) {
    console.error(USAGE);
    return 2;
  }
  let r;
  try {
    r = route(kind, { full: rest.includes("--full") });
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  console.log(`${kind}: ${r.who}. ${r.next}${r.label ? ` Record it as "${r.label}".` : ""}`);
  return r.goes ? 0 : 1;
}

/** True when node started this file, also through a symlink (#439). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
