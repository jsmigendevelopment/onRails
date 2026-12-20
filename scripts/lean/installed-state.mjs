#!/usr/bin/env node
// #3060 slice 3: how much of the startup gap between two installed projects comes from project state. Measures each
// local project root separately, per target, with hook-cost.mjs's hookCost() (the SessionStart hook split into fixed
// text and the docs/state.md excerpt) and context-size.mjs's measureTarget() (the startup total), then splits the
// difference into excerpt, fixed hook text and everything else (instructions and skill listing). Against the M1 limit
// from m1-remaining.mjs (8,958 B, docs/lean-core.md) it shows the bytes above the limit with the excerpt difference
// and without it (the project's total minus that difference).
// A target is unavailable when its evidence is absent: a root that isn't a directory, no docs/state.md, a hook config
// that doesn't run the SessionStart hook, or a missing instruction file. An unavailable target is never counted as a
// zero difference, and it is kept out of the measured denominator.
// Counts only: never the state text, never a path. Read-only: local files only, no network, no git, no writes.
//   node scripts/lean/installed-state.mjs [--json] --base <project root> --project <project root>
// Input: two complete project roots on this machine, e.g. a clean install and the same install after its
// docs/state.md grew:
//   node scripts/lean/installed-state.mjs --base ../clean-install --project ../my-app
// Exit 0: every target measured. Exit 1: the report printed, but a target is unavailable. Exit 2: bad arguments.
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TARGETS, measureTarget } from "./context-size.mjs";
import { hookCost } from "./hook-cost.mjs";
import { M1_LIMIT } from "./m1-remaining.mjs";

const USAGE = "usage: installed-state.mjs [--json] --base <project root> --project <project root>";
const HOOK_SCRIPT = "session-start.mjs";

const isDir = (path) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** Why one root can't measure `target`, or null when its evidence is all there. */
export function gap(root, target) {
  if (!isDir(root)) return "root is not a directory";
  const spec = TARGETS[target];
  if (!existsSync(join(root, "docs/state.md"))) return "no docs/state.md";
  const hooks = join(root, spec.hooks);
  if (!existsSync(hooks) || !readFileSync(hooks, "utf8").includes(HOOK_SCRIPT)) return `${spec.hooks} does not run the SessionStart hook`;
  if (!existsSync(join(root, spec.instructions))) return `no ${spec.instructions}`;
  return null;
}

/** One root's counts for one target: hook fixed text, excerpt, the rest of startup, and the startup total. */
function measure(root, target) {
  const hook = hookCost(root, target);
  const total = measureTarget(root, target).bytes;
  return { fixed: hook.fixed.bytes, excerpt: hook.excerpt.bytes, other: total - hook.total.bytes, total };
}

/** One target's comparison, or an unavailable row naming which side lacks evidence. */
export function compareTarget(base, project, target, limit = M1_LIMIT) {
  const missing = [["base", gap(base, target)], ["project", gap(project, target)]].filter(([, why]) => why);
  if (missing.length) {
    return { target, status: "unavailable", reason: missing.map(([side, why]) => `${side}: ${why}`).join("; ") };
  }
  const b = measure(base, target);
  const p = measure(project, target);
  const change = { excerpt: p.excerpt - b.excerpt, fixed: p.fixed - b.fixed, other: p.other - b.other, total: p.total - b.total };
  const above = (bytes) => Math.max(0, bytes - limit);
  return {
    target,
    status: "measured",
    base: b,
    project: p,
    change,
    aboveLimit: { withExcerptChange: above(p.total), withoutExcerptChange: above(p.total - change.excerpt) },
  };
}

/** Every target: rows plus the measured denominator. */
export function compare(base, project, limit = M1_LIMIT) {
  const rows = Object.keys(TARGETS).map((target) => compareTarget(base, project, target, limit));
  const measured = rows.filter((r) => r.status === "measured").length;
  return { limit, targets: rows.length, measured, unavailable: rows.length - measured, rows };
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));

/** The plain-text report: counts only. */
export function format(result) {
  const lines = [`Project state in the startup gap, project minus base (bytes; limit ${result.limit} B per target, docs/lean-core.md)`, ""];
  for (const r of result.rows) {
    if (r.status === "unavailable") {
      lines.push(`${r.target}: unavailable (${r.reason})`);
      continue;
    }
    const c = r.change;
    lines.push(
      `${r.target}: total ${r.base.total} -> ${r.project.total} (${signed(c.total)})`,
      `  state excerpt ${signed(c.excerpt)}  fixed hook text ${signed(c.fixed)}  instructions and skills ${signed(c.other)}`,
      `  above the limit: ${r.aboveLimit.withExcerptChange} B with the excerpt change, ${r.aboveLimit.withoutExcerptChange} B without it`,
    );
  }
  lines.push("", `measured: ${result.measured} of ${result.targets} targets (unavailable targets are left out of the measured count)`);
  return `${lines.join("\n")}\n`;
}

function parse(argv) {
  const opts = { json: false, base: null, project: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") opts.json = true;
    else if ((argv[i] === "--base" || argv[i] === "--project") && argv[i + 1] && !argv[i + 1].startsWith("-")) opts[argv[i].slice(2)] = argv[++i];
    else return null;
  }
  return opts.base && opts.project ? opts : null;
}

function main(argv) {
  const opts = parse(argv);
  if (!opts) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const result = compare(opts.base, opts.project);
  process.stdout.write(opts.json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
  return result.unavailable ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
