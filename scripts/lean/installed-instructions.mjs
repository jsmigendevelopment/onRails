#!/usr/bin/env node
// #3060 slice 4: locates local instruction additions outside the shared kit. Compares an installed project's
// instruction files with a clean reference project's, both supplied as local roots, using context-size.mjs's expand()
// read-only. AGENTS.md (the Codex instruction file) is the shared text both hosts load; CLAUDE.md imports it with a
// whole-line `@AGENTS.md`. Each Claude instruction total is split into the shared part (the imported AGENTS.md text)
// and the host-only part (CLAUDE.md's own lines and any other import), so a local Claude-only addition shows as a
// host-only change with zero shared change, and the shared import is counted once in the combined total.
// A target whose instruction file is absent in either root (or whose AGENTS.md import points at a missing file) is
// unavailable: its evidence is absent, so it is kept out of the measured count and never reported as unchanged.
// Counts only: bytes per part, never file text or paths. It only reads the roots it is given: no network, no git, no
// writes, no install and no fallback checkout.
//   node scripts/lean/installed-instructions.mjs [--json] <reference root> <installed root>
// Input: two local project roots, e.g. a clean `npx onrails` install and the project as it is today:
//   node scripts/lean/installed-instructions.mjs ~/clean-project ~/my-project
// Exit 0: every target measured in both roots. Exit 1: the report printed, but a target is unavailable.
// Exit 2: bad arguments.
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TARGETS, expand } from "./context-size.mjs";

const USAGE = "usage: installed-instructions.mjs [--json] <reference root> <installed root>";
const SHARED = TARGETS.codex.instructions;
const bytesOf = (text) => Buffer.byteLength(text, "utf8");
const isDir = (root) => { try { return statSync(root).isDirectory(); } catch { return false; } };

/** One target's instruction bytes in one root, split into shared and host-only, or why it can't be measured. */
export function split(root, target) {
  const file = TARGETS[target].instructions;
  if (!isDir(root)) return { available: false, reason: "project root not found" };
  if (!existsSync(join(root, file))) return { available: false, reason: `${file} missing` };
  const total = bytesOf(expand(root, file).text);
  if (file === SHARED) return { available: true, total, shared: total, hostOnly: 0 };
  const importsShared = readFileSync(join(root, file), "utf8").split("\n").some((line) => /^@(\S+)\s*$/.exec(line)?.[1] === SHARED);
  if (!importsShared) return { available: true, total, shared: 0, hostOnly: total };
  if (!existsSync(join(root, SHARED))) return { available: false, reason: `${SHARED} import missing` };
  // Expanding with the shared file already seen drops its text and keeps everything else this host loads.
  const hostOnly = bytesOf(expand(root, file, new Set([join(root, SHARED)])).text);
  return { available: true, total, shared: total - hostOnly, hostOnly };
}

const delta = (a, b) => ({ total: b.total - a.total, shared: b.shared - a.shared, hostOnly: b.hostOnly - a.hostOnly });

/** The comparison: per-target rows, the combined total with the shared import counted once, and the counts. */
export function compare(referenceRoot, installedRoot) {
  const rows = Object.keys(TARGETS).map((target) => {
    const reference = split(referenceRoot, target);
    const installed = split(installedRoot, target);
    if (!reference.available || !installed.available) {
      const reason = [!reference.available && `reference: ${reference.reason}`, !installed.available && `installed: ${installed.reason}`].filter(Boolean).join("; ");
      return { target, status: "unavailable", reason, reference: null, installed: null, change: null };
    }
    return { target, status: "measured", reference, installed, change: delta(reference, installed) };
  });
  const measured = rows.filter((r) => r.status === "measured");
  // Shared text is AGENTS.md as Codex loads it; combined = shared once + each host's own text. Needs every target.
  const combined = (side) => {
    if (measured.length !== rows.length) return null;
    const codex = rows.find((r) => r.target === "codex")[side];
    return codex.shared + rows.reduce((sum, r) => sum + r[side].hostOnly, 0);
  };
  const reference = combined("reference");
  const installed = combined("installed");
  return {
    targets: rows.length,
    measured: measured.length,
    unavailable: rows.length - measured.length,
    sharedChange: measured.length === rows.length ? rows.find((r) => r.target === "codex").change.shared : null,
    hostOnlyChange: Object.fromEntries(measured.map((r) => [r.target, r.change.hostOnly])),
    combined: reference == null ? null : { reference, installed, change: installed - reference },
    rows,
  };
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));

/** The plain-text report: one line per target, then the shared and host-only changes and the counts. */
export function format(result) {
  const lines = ["Instruction bytes, installed project against its reference (shared = AGENTS.md, counted once)", ""];
  for (const r of result.rows) {
    if (r.status === "unavailable") { lines.push(`${r.target}: unavailable (${r.reason})`); continue; }
    const side = (s) => `${s.total} B (shared ${s.shared}, host-only ${s.hostOnly})`;
    lines.push(`${r.target}: reference ${side(r.reference)}, installed ${side(r.installed)}, change ${signed(r.change.total)} B (shared ${signed(r.change.shared)}, host-only ${signed(r.change.hostOnly)})`);
  }
  lines.push(
    "",
    `shared change: ${result.sharedChange == null ? "unavailable" : `${signed(result.sharedChange)} B`}`,
    `combined: ${result.combined == null ? "unavailable" : `reference ${result.combined.reference} B, installed ${result.combined.installed} B, change ${signed(result.combined.change)} B`}`,
    `measured: ${result.measured} of ${result.targets} targets (unavailable targets are left out of the measured count)`,
  );
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const json = argv[0] === "--json";
  const roots = json ? argv.slice(1) : argv;
  if (roots.length !== 2 || roots.some((r) => r.startsWith("-"))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const result = compare(roots[0], roots[1]);
  process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
  return result.unavailable ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
