#!/usr/bin/env node
// #3060 slice 1: measures an installed project against a reference checkout. Runs context-size.mjs's measureAll()
// separately on each of two local project roots the caller names, shows per target (and per part) the reference bytes,
// the installed bytes and the signed difference, and checks each installed total against the M1 limit with
// m1-remaining.mjs's remaining().
// Both roots are required: there is no default root and no fallback to this checkout, and nothing is installed.
// A target is measured only when both roots hold its instruction file and every whole-line @import in it. Otherwise its
// evidence is absent: the target is marked unavailable, kept out of the measured count, and never credited as a pass
// (context-size.mjs alone would count a missing file as 0 B). A root that is not a directory makes every target unavailable.
// Counts only: bytes per target and part, never file text, and never the roots' paths.
// It only reads the two roots: no network, no git, no writes.
//   node scripts/lean/installed-startup.mjs [--json] --reference <clean project root> --installed <installed project root>
// Input: two project roots on this machine, e.g. a clean checkout of the kit and a project that installed it:
//   node scripts/lean/installed-startup.mjs --reference ~/code/reference --installed ~/code/my-app
// Exit 0: every target measured (passing the limit or not). Exit 1: the report printed, but a target is unavailable.
// Exit 2: bad arguments.
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TARGETS, expand, measureAll } from "./context-size.mjs";
import { M1_LIMIT, remaining } from "./m1-remaining.mjs";

const USAGE = "usage: installed-startup.mjs [--json] --reference <project root> --installed <project root>";

const isDir = (root) => {
  try {
    return statSync(root).isDirectory();
  } catch {
    return false;
  }
};

/** Why `root` lacks the evidence `target` needs (its instruction file and each file it imports), or null when it has it. */
export function absentEvidence(root, target) {
  if (!isDir(root)) return "project root not found";
  const file = TARGETS[target].instructions;
  if (!existsSync(join(root, file))) return `${file} missing`;
  const missing = [];
  for (const read of expand(root, file).files) {
    for (const line of readFileSync(join(root, read), "utf8").split("\n")) {
      const imported = /^@(\S+)\s*$/.exec(line)?.[1];
      if (imported && !existsSync(join(root, imported)) && !missing.includes(imported)) missing.push(imported);
    }
  }
  return missing.length ? `${missing.join(", ")} missing (imported)` : null;
}

/** The comparison: one row per target, in context-size.mjs's order, and the measured count. */
export function compare(referenceRoot, installedRoot, limit = M1_LIMIT) {
  const reference = isDir(referenceRoot) ? measureAll(referenceRoot) : null;
  const installed = isDir(installedRoot) ? measureAll(installedRoot) : null;
  const rows = Object.keys(TARGETS).map((target) => {
    const gaps = [["reference", referenceRoot], ["installed", installedRoot]]
      .map(([side, root]) => [side, absentEvidence(root, target)])
      .filter(([, why]) => why)
      .map(([side, why]) => `${side}: ${why}`);
    if (gaps.length) return { target, status: "unavailable", reason: gaps.join("; ") };
    const ref = reference.targets.find((t) => t.target === target);
    const ins = installed.targets.find((t) => t.target === target);
    const parts = ins.parts.map((p) => {
      const r = ref.parts.find((q) => q.part === p.part).bytes;
      return { part: p.part, reference: r, installed: p.bytes, difference: p.bytes - r };
    });
    return { target, status: "measured", reference: ref.bytes, installed: ins.bytes, difference: ins.bytes - ref.bytes, parts, ins };
  });
  // The installed totals go through m1-remaining.mjs; an unavailable target is left out, so remaining() reports it missing.
  const m1 = remaining({ targets: rows.filter((r) => r.status === "measured").map((r) => r.ins) }, limit);
  const targets = rows.map(({ ins, ...row }) => {
    if (row.status !== "measured") return { ...row, m1: null };
    const t = m1.targets.find((m) => m.target === row.target);
    return { ...row, m1: { status: t.status, bytes: t.bytes, limit: t.limit, toCut: t.toCut, passes: t.passes } };
  });
  const measured = targets.filter((t) => t.status === "measured");
  return {
    limit,
    targets: targets.length,
    measured: measured.length,
    unavailable: targets.length - measured.length,
    passing: measured.filter((t) => t.m1.passes).length,
    rows: targets,
  };
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));

/** The plain-text report: per target the totals and part differences, then the counts. */
export function format(result) {
  const lines = [`Installed project vs reference checkout, startup bytes (M1 limit ${result.limit} B per target, docs/lean-core.md)`];
  for (const t of result.rows) {
    lines.push("", t.target);
    if (t.status !== "measured") {
      lines.push(`  unavailable (${t.reason}): not measured, not counted`);
      continue;
    }
    lines.push(`  reference ${t.reference} B  installed ${t.installed} B  difference ${signed(t.difference)} B`);
    for (const p of t.parts) lines.push(`    ${p.part}: ${p.reference} B -> ${p.installed} B (${signed(p.difference)} B)`);
    lines.push(`  installed against M1: ${t.m1.passes ? "PASS" : "FAIL"}, ${t.m1.toCut} B to cut`);
  }
  lines.push(
    "",
    `measured: ${result.measured} of ${result.targets} targets (unavailable targets are left out of the measured count)`,
    `installed within the limit: ${result.passing} of ${result.measured} measured`,
  );
  return `${lines.join("\n")}\n`;
}

/** The two roots from the arguments, or null when they're incomplete or unknown. */
function parse(argv) {
  const args = { json: false, reference: null, installed: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") args.json = true;
    else if ((a === "--reference" || a === "--installed") && argv[i + 1] && !argv[i + 1].startsWith("--")) args[a.slice(2)] = argv[++i];
    else return null;
  }
  return args.reference && args.installed ? args : null;
}

function main(argv) {
  const args = parse(argv);
  if (!args) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const result = compare(args.reference, args.installed);
  process.stdout.write(args.json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
  return result.unavailable ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
