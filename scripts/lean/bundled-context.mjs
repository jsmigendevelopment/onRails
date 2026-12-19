#!/usr/bin/env node
// #3014 slice 3: measures the startup text the checked-in kit (plugin/cli/kit/files/core) actually supplies, next to
// the source repo, with the unchanged context-size.mjs meter run on each root separately. Per target and part: source
// bytes, bundle bytes and the difference. A positive difference is savings the source has that the bundled copy still
// lacks (a stale copy). Every startup component the meter reads (instruction file and its @imports, skills folder, hook
// config, and docs/state.md when that config runs the session-start hook) is checked in both trees. A component absent
// from either tree marks its part, and the target, incomplete: its difference is not reported, and nothing is ever read
// from the other tree to fill the gap. This compares checked-in files; it is not proof of what an install copies.
// Read-only: no network, no git, no writes.
//   node scripts/lean/bundled-context.mjs [--json] [--source <repo>] [--bundle <dir>]
// Exit 0: every target compared completely. Exit 1: the report printed, but a comparison is incomplete. Exit 2: bad
// arguments.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TARGETS, measureTarget } from "./context-size.mjs";

const USAGE = "usage: bundled-context.mjs [--json] [--source <repo>] [--bundle <dir>]";
/** The checked-in kit tree, relative to the source repo. */
export const BUNDLE_DIR = "plugin/cli/kit/files/core";
// The file the session-start hook excerpts, and the marker context-size.mjs looks for in a hook config.
const STATE_FILE = "docs/state.md";
const HOOK_SCRIPT = "session-start.mjs";

const readOr = (file) => (existsSync(file) ? readFileSync(file, "utf8") : "");

/** The instruction file and every file it @imports (whole-line, as context-size.mjs expands them), found or not. */
function instructionFiles(root, file, seen = new Set()) {
  if (seen.has(file)) return [];
  seen.add(file);
  const path = join(root, file);
  if (!existsSync(path)) return [file];
  const files = [file];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const imported = /^@(\S+)\s*$/.exec(line);
    if (imported) files.push(...instructionFiles(root, imported[1], seen));
  }
  return files;
}

/** Each part's startup components in one tree: `{ instructions: [...], skills: [...], hook: [...] }`. */
function componentsIn(root, spec) {
  const hook = [spec.hooks];
  if (readOr(join(root, spec.hooks)).includes(HOOK_SCRIPT)) hook.push(STATE_FILE);
  return { instructions: instructionFiles(root, spec.instructions), skills: [spec.skills], hook };
}

/** The components either tree expects for `target`, and which of them each tree lacks. */
export function components(sourceRoot, bundleRoot, target) {
  const spec = TARGETS[target];
  const fromSource = componentsIn(sourceRoot, spec);
  const fromBundle = componentsIn(bundleRoot, spec);
  const result = {};
  for (const part of Object.keys(fromSource)) {
    const expected = [...new Set([...fromSource[part], ...fromBundle[part]])];
    result[part] = {
      expected,
      missingFromSource: expected.filter((f) => !existsSync(join(sourceRoot, f))),
      missingFromBundle: expected.filter((f) => !existsSync(join(bundleRoot, f))),
    };
  }
  return result;
}

/** One target compared: each part's bytes in both trees, its difference, or why it can't be compared. */
export function compareTarget(sourceRoot, bundleRoot, target) {
  const source = measureTarget(sourceRoot, target);
  const bundle = measureTarget(bundleRoot, target);
  const found = components(sourceRoot, bundleRoot, target);
  const parts = source.parts.map((s) => {
    const b = bundle.parts.find((p) => p.part === s.part);
    const { missingFromSource, missingFromBundle } = found[s.part];
    const complete = missingFromSource.length === 0 && missingFromBundle.length === 0;
    return {
      part: s.part,
      sourceBytes: s.bytes,
      bundleBytes: b.bytes,
      complete,
      difference: complete ? b.bytes - s.bytes : null,
      missingFromSource,
      missingFromBundle,
    };
  });
  const complete = parts.every((p) => p.complete);
  const difference = complete ? bundle.bytes - source.bytes : null;
  const savingsMissing = parts.reduce((sum, p) => sum + (p.complete && p.difference > 0 ? p.difference : 0), 0);
  const status = !complete ? "incomplete" : difference === 0 && parts.every((p) => p.difference === 0) ? "same" : "differs";
  return {
    target,
    status,
    complete,
    sourceBytes: source.bytes,
    bundleBytes: bundle.bytes,
    difference,
    savingsMissing,
    parts,
  };
}

/** Every target, the source tree against the bundle tree. */
export function compare(sourceRoot, bundleRoot) {
  const targets = Object.keys(TARGETS).map((target) => compareTarget(sourceRoot, bundleRoot, target));
  return {
    source: sourceRoot,
    bundle: bundleRoot,
    note: "Checked-in files only, not proof of what an install supplies.",
    complete: targets.every((t) => t.complete),
    targets,
  };
}

const signed = (n) => (n === null ? "n/a" : n > 0 ? `+${n}` : String(n));

/** The plain-text report. */
export function format(report) {
  const row = (label, s, b, d) => `  ${label.padEnd(13)}${String(s).padStart(8)}${String(b).padStart(8)}${d.padStart(8)}`;
  const lines = [
    `Startup bytes: source ${report.source} vs bundle ${report.bundle}`,
    report.note,
  ];
  for (const t of report.targets) {
    lines.push("", `${t.target}: ${t.status}`, row("part", "source", "bundle", "diff"));
    for (const p of t.parts) lines.push(row(p.part, p.sourceBytes, p.bundleBytes, signed(p.difference)));
    lines.push(row("total", t.sourceBytes, t.bundleBytes, signed(t.difference)));
    if (t.savingsMissing > 0) lines.push(`  stale: the bundle lacks ${t.savingsMissing} B of savings the source has`);
    for (const p of t.parts) {
      if (p.missingFromBundle.length) lines.push(`  incomplete ${p.part}: absent from bundle: ${p.missingFromBundle.join(", ")}`);
      if (p.missingFromSource.length) lines.push(`  incomplete ${p.part}: absent from source: ${p.missingFromSource.join(", ")}`);
    }
  }
  lines.push("", report.complete ? "Comparison complete." : "Comparison incomplete: absent parts are not counted as savings.");
  return lines.join("\n") + "\n";
}

function main(argv) {
  const value = (flag) => {
    const at = argv.indexOf(flag);
    if (at === -1) return undefined;
    const v = argv[at + 1];
    return v && !v.startsWith("--") ? v : null;
  };
  const source = value("--source");
  const bundle = value("--bundle");
  const known = new Set(["--json", "--source", "--bundle", source, bundle]);
  if (source === null || bundle === null || argv.some((a) => !known.has(a))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const sourceRoot = source ?? fileURLToPath(new URL("../..", import.meta.url));
  const bundleRoot = bundle ?? join(sourceRoot, BUNDLE_DIR);
  if (!existsSync(sourceRoot) || !existsSync(bundleRoot)) {
    process.stderr.write(`bundled-context: no such directory: ${existsSync(sourceRoot) ? bundleRoot : sourceRoot}\n`);
    return 2;
  }
  const report = compare(sourceRoot, bundleRoot);
  process.stdout.write(argv.includes("--json") ? JSON.stringify(report, null, 2) + "\n" : format(report));
  return report.complete ? 0 : 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
