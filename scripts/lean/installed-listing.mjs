#!/usr/bin/env node
// #3060 slice 2: finds the project-only skills that add to an installed project's startup listing. For each target it
// runs context-size.mjs's skillListing() on the installed project and on a supplied clean project (the same kit with
// no project changes), then splits the listing bytes into added skills (installed only), removed skills (clean only)
// and changed skills (in both, with a different listing line size), and reconciles them with the signed total:
//   added - removed + changed = installed listing bytes - clean listing bytes
// A changed description of the same byte size is not visible here: skillListing gives bytes, not text.
// Counts and bytes only: never a skill name, a description or a path, so a private project's listing stays private.
// A target whose skills folder is absent from either root has no evidence: it is marked unavailable and kept out of
// the measured denominator, never counted as zero. A root that is not a folder makes every target unavailable.
// It only reads the two roots: no network, no git, no writes, nothing installed, no fallback checkout.
//   node scripts/lean/installed-listing.mjs [--json] --installed <project root> --clean <clean project root>
// Input: two complete local project roots, e.g. the installed project and a fresh `npx onrails init` of the same kit
// version in an empty folder. Each holds .claude/skills and .agents/skills (context-size.mjs's TARGETS).
// Exit 0: every target measured. Exit 1: the report printed, but a target is unavailable. Exit 2: bad arguments.
import { existsSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TARGETS, skillListing } from "./context-size.mjs";

const USAGE = "usage: installed-listing.mjs [--json] --installed <project root> --clean <clean project root>";

const isDir = (path) => typeof path === "string" && path !== "" && existsSync(path) && statSync(path).isDirectory();

/** Listing bytes by skill name (a repeated name adds up, as skillListing's total does). */
function byName(listing) {
  const map = new Map();
  for (const s of listing.skills) map.set(s.skill, (map.get(s.skill) ?? 0) + s.bytes);
  return map;
}

/** One target's split from two skillListing() results: counts and bytes only. */
export function compareListings(installed, clean) {
  const now = byName(installed);
  const before = byName(clean);
  const added = { count: 0, bytes: 0 };
  const removed = { count: 0, bytes: 0 };
  const changed = { count: 0, bytes: 0 };
  for (const [name, bytes] of now) {
    if (!before.has(name)) {
      added.count += 1;
      added.bytes += bytes;
    } else if (before.get(name) !== bytes) {
      changed.count += 1;
      changed.bytes += bytes - before.get(name);
    }
  }
  for (const [name, bytes] of before) {
    if (!now.has(name)) {
      removed.count += 1;
      removed.bytes += bytes;
    }
  }
  const total = installed.bytes - clean.bytes;
  const parts = added.bytes - removed.bytes + changed.bytes;
  return {
    installedBytes: installed.bytes,
    cleanBytes: clean.bytes,
    added,
    removed,
    changed,
    total,
    reconciled: parts === total,
  };
}

/** One target measured in both roots, or unavailable with the reason when either side has no skills folder. */
export function compareTarget(installedRoot, cleanRoot, target) {
  const dir = TARGETS[target].skills;
  const missing = [];
  if (!isDir(installedRoot) || !isDir(join(installedRoot, dir))) missing.push("installed");
  if (!isDir(cleanRoot) || !isDir(join(cleanRoot, dir))) missing.push("clean");
  if (missing.length) {
    return { target, status: "unavailable", reason: `${dir} absent in the ${missing.join(" and ")} project` };
  }
  return { target, status: "measured", ...compareListings(skillListing(join(installedRoot, dir)), skillListing(join(cleanRoot, dir))) };
}

/** Every target: per-target rows and the measured denominator (unavailable targets are left out of it). */
export function compareAll(installedRoot, cleanRoot) {
  const targets = Object.keys(TARGETS).map((t) => compareTarget(installedRoot, cleanRoot, t));
  const measured = targets.filter((t) => t.status === "measured");
  return {
    targets: targets.length,
    measured: measured.length,
    unavailable: targets.length - measured.length,
    reconciled: measured.every((t) => t.reconciled),
    rows: targets,
  };
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));

/** The plain-text report: one block per target, then the counts. */
export function format(result) {
  const lines = ["Project-only skill listing bytes, installed project vs clean project (counts only)", ""];
  for (const t of result.rows) {
    if (t.status !== "measured") {
      lines.push(`${t.target}: unavailable (${t.reason})`);
      continue;
    }
    lines.push(
      `${t.target}: ${t.installedBytes} B installed, ${t.cleanBytes} B clean, ${signed(t.total)} B total`,
      `  added: ${t.added.count} skills, +${t.added.bytes} B`,
      `  removed: ${t.removed.count} skills, -${t.removed.bytes} B`,
      `  changed: ${t.changed.count} skills, ${signed(t.changed.bytes)} B`,
      `  reconciled: ${t.reconciled ? "yes" : "no"} (added - removed + changed = total)`,
    );
  }
  lines.push("", `measured: ${result.measured} of ${result.targets} targets (unavailable targets are left out of the measured count)`);
  return `${lines.join("\n")}\n`;
}

/** The two roots from argv, or null when the arguments are bad. */
export function parseArgs(argv) {
  const out = { json: false, installed: null, clean: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") out.json = true;
    else if (arg === "--installed" || arg === "--clean") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--") || out[arg.slice(2)] !== null) return null;
      out[arg.slice(2)] = value;
      i += 1;
    } else return null;
  }
  return out.installed && out.clean ? out : null;
}

function main(argv) {
  const args = parseArgs(argv);
  if (!args) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const result = compareAll(args.installed, args.clean);
  process.stdout.write(args.json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
  return result.unavailable ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
