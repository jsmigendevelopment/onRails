// brain: `onrails brain index`, which writes the project brain's private index to .onrails/brain/index.json and prints
// what changed since the last one (#2437). Deterministic: git and files only, never a model call.
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildIndex, refresh } from "./brain-index.mjs";
import { revisionReader, treeReader } from "./brain-read.mjs";

const USAGE = "Use: npx onrails brain index [dir] [--rev <commit>] [--against <commit>] [--dry-run] [--json]";
const FLAGS = new Set(["--dry-run", "--json"]);
const VALUE_FLAGS = new Set(["--rev", "--against"]);

/** The repo root that holds `dir`, or `dir` itself outside a repo. */
function rootOf(dir) {
  try { return execFileSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return dir; }
}

const isLink = (path) => { try { return lstatSync(path).isSymbolicLink(); } catch { return false; } };
const exists = (path) => { try { lstatSync(path); return true; } catch { return false; } };

/** Why the index can't be written under `root`, or null. Never through a link, never into a folder git tracks. */
export function unsafeFolder(root) {
  for (const p of [".onrails", ".onrails/brain", ".onrails/brain/index.json"]) if (isLink(join(root, p))) return `${p} is a link`;
  let tracked = "";
  try { tracked = execFileSync("git", ["-C", root, "ls-files", "--", ".onrails/brain"], { stdio: ["ignore", "pipe", "ignore"] }).toString(); } catch { /* not a repo: nothing is tracked */ }
  return tracked.trim() ? "git tracks files in .onrails/brain, and the index must stay private" : null;
}

/** Writes the index atomically, and a .gitignore of `*` into a new .onrails folder so it ignores itself. */
function save(root, index) {
  const dir = join(root, ".onrails", "brain");
  const fresh = !exists(join(root, ".onrails"));
  mkdirSync(dir, { recursive: true });
  if (fresh) writeFileSync(join(root, ".onrails", ".gitignore"), "*\n");
  const file = join(dir, "index.json");
  writeFileSync(`${file}.tmp`, `${JSON.stringify(index, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
  return file;
}

function load(root) {
  try { return JSON.parse(readFileSync(join(root, ".onrails", "brain", "index.json"), "utf8")); } catch { return null; }
}

function parse(argv) {
  const opts = { flags: new Set(), values: {}, args: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (VALUE_FLAGS.has(a)) {
      if (!argv[i + 1] || argv[i + 1].startsWith("-")) return { error: `${a} needs a commit` };
      opts.values[a.slice(2)] = argv[++i];
    } else if (FLAGS.has(a)) opts.flags.add(a);
    else if (a.startsWith("-")) return { error: `Unknown option: ${a}` };
    else opts.args.push(a);
  }
  return opts;
}

/** The report a person reads: counts, unavailable sources, reconciliations and stale marks. */
export function summary(index) {
  const r = index.last_run;
  const lines = [`brain index at ${index.revision?.slice(0, 12) ?? "a folder outside git"}: ${r.topics} topics, ${r.model_calls} model calls`];
  lines.push(r.baseline ? "first index: a baseline, nothing to compare" : `since ${r.previous_revision?.slice(0, 12) ?? "the last index"}: ${r.added.length} added, ${r.changed.length} changed, ${r.removed.length} removed, ${r.moved.length} moved`);
  for (const [id, s] of Object.entries(index.sources)) if (s.status === "unavailable") lines.push(`– ${id}: unavailable (${s.path} ${s.reason})`);
  for (const m of r.moved) lines.push(`moved: ${m.from} → ${m.to}`);
  for (const c of r.reconcile) {
    const how = c.scope === "partial" ? `in part (${c.part ?? "a part"})` : "whole";
    lines.push(`reconcile: decision ${c.decision} replaces ${c.replaces} ${how}; ${c.replaces} is now ${c.status}${c.kept ? `, keeping its ${c.kept} part` : ""}. Rule: ${c.rule}`);
  }
  for (const id of r.stale) lines.push(`stale: ${id} (because ${index.stale[id].because.join(", ")} changed)`);
  return lines.join("\n");
}

/** `onrails brain index`. Returns the exit code. */
export function brain(argv, out = console.log, err = console.error) {
  const opts = parse(argv);
  if (opts.error || opts.args[0] !== "index") return err(opts.error ?? USAGE), 1;
  const root = rootOf(resolve(opts.args[1] ?? "."));
  let next, previous;
  try {
    next = buildIndex(opts.values.rev ? revisionReader(root, opts.values.rev) : treeReader(root));
    previous = opts.values.against ? refresh(null, buildIndex(revisionReader(root, opts.values.against))) : load(root);
  } catch (e) {
    return err(`brain index: ${e.message}`), 1;
  }
  const index = refresh(previous, next);
  if (!opts.flags.has("--dry-run")) {
    const why = unsafeFolder(root);
    if (why) return err(`brain index: not written, ${why}.`), 1;
    save(root, index);
  }
  out(opts.flags.has("--json") ? JSON.stringify(index.last_run, null, 2) : summary(index));
  return 0;
}
