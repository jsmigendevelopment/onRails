#!/usr/bin/env node
// The decision sign-off check (#1506): a builder never decides. Every decision a range adds names the PM or CTO session
// that made it.
//   node decision-signoff.mjs <base> <head>
// It reads this checkout's git between the merge base of <base> and <head>, and <head>. It checks every
// `docs/decisions/*.md` the range adds (a rename or copy that lands a new path counts as added) and every table row it
// adds to `docs/decisions.md` (any case, as a case-insensitive disk sees it). Existing files and rows are never checked.
// - A file passes with one `- **Signed off:** PM <session>` or `- **Signed off:** CTO <session>` line after its
//   `- **Originator:**` line. A line in an HTML comment or a fenced code block doesn't count: a reader can't see it.
// - A row passes when its last cell ends with `Signed off: PM <session>` or `Signed off: CTO <session>`. A row is a
//   table line at <head> whose exact text isn't at the merge base, so an edited row counts as added.
// The role is exactly `PM` or `CTO`. The session is one token, with no spaces, that doesn't name a builder (no "build" in
// it, any case). Spaces between the parts and one trailing period are allowed. Anything else fails.
// It reads only through git, with no hooks, textconv or attributes, and runs nothing from the range.
// Exit 0: every added decision is signed off. 1: one isn't, named on stderr. 2: a usage error, a ref that isn't a
// commit, no merge base (a shallow-history gap) or any git error. Never a pass.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkoutRoot, git } from "./pr-size-trust.mjs";

const SAFE_REF = /^(?!-)[\w./@^~-]+$/;
const USAGE = "Usage: decision-signoff.mjs <base> <head>, two commits in this checkout, such as origin/main HEAD";
const TABLE = /^docs\/decisions\.md$/i;
const DECISION_FILE = /^docs\/decisions\/.+\.md$/i;
const ORIGINATOR = /^- \*\*Originator:\*\*/;
const SIGN_OFF_LINE = /^-[ \t]+\*\*Signed off:\*\*(.*)$/i;
const SIGN_OFF_CELL = /Signed off:([^|]*)$/i;
// The part after "Signed off:": the role, one session token, then at most one period.
const SIGNER = /^[ \t]*(\S+)(?:[ \t]+(\S+?))?[ \t]*\.?[ \t]*$/;
const ROLES = new Set(["PM", "CTO"]);
const REGULAR = /^100(?:644|755)$/;

/** Null when `signer` (the text after "Signed off:") names a PM or CTO session; otherwise why not. */
export function signerProblem(signer) {
  const [, role, session] = SIGNER.exec(signer) ?? [];
  if (!role) return "the sign-off isn't `PM <session>` or `CTO <session>`";
  if (!ROLES.has(role)) return `the sign-off names "${role}", not PM or CTO`;
  if (!session || session === ".") return `the sign-off names ${role} with no session`;
  if (/build/i.test(session)) return `the sign-off names a builder's session (${session})`;
  if (!/[\p{L}\p{N}]/u.test(session)) return `the sign-off's session (${session}) has no letter or digit`;
  return null;
}

/** The text a reader sees: no HTML comments or fenced code blocks, so a hidden line never counts. */
function shown(text) {
  return String(text).replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/^ {0,3}((`|~)\2{2,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1\2*[ \t]*$|(?![\s\S]))/gm, "");
}

/** Null when a decision file's text has one PM or CTO sign-off line after its Originator line; otherwise why not. */
export function fileProblem(text) {
  const lines = shown(text).split("\n");
  const originator = lines.findIndex((line) => ORIGINATOR.test(line));
  const signed = lines.map((line, i) => ({ i, m: SIGN_OFF_LINE.exec(line) })).filter((s) => s.m);
  if (!signed.length) return "no `- **Signed off:** PM <session>` or `CTO <session>` line";
  if (signed.length > 1) return `${signed.length} sign-off lines; a decision has one`;
  if (originator < 0) return "no `- **Originator:**` line before the sign-off";
  if (signed[0].i < originator) return "the sign-off line comes before the Originator line";
  return signerProblem(signed[0].m[1]);
}

const isRow = (line) => /^\s*\|/.test(line) && !/^\s*\|[\s:|-]*$/.test(line);
const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

/** The table rows in `head` text that aren't in `base` text, counted line by line, so a repeated row counts each time. */
export function addedRows(base, head) {
  const seen = new Map();
  for (const line of String(base).split(/\r?\n/)) seen.set(line, (seen.get(line) ?? 0) + 1);
  const added = [];
  for (const line of String(head).split(/\r?\n/)) {
    const left = seen.get(line) ?? 0;
    if (left > 0) seen.set(line, left - 1);
    else if (isRow(line) && cells(line)[0] !== "#") added.push(line);
  }
  return added;
}

/** Null when a table row's last cell ends with a PM or CTO sign-off; otherwise why not. */
export function rowProblem(line) {
  const last = cells(line).filter(Boolean).at(-1) ?? "";
  const m = SIGN_OFF_CELL.exec(last);
  if (!m) return "its last cell has no `Signed off: PM <session>` or `CTO <session>`";
  return signerProblem(m[1]);
}

const run = (args) => git(args, { cwd: checkoutRoot() });

function commit(ref) {
  try {
    return run(["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`]).trim();
  } catch (error) {
    throw new Error(`${ref} isn't a commit in this checkout (${error.message}).`);
  }
}

/** { mode, sha } of `path` at `rev`, or null when it isn't there. */
function entry(rev, path) {
  const out = run(["ls-tree", "-z", "--full-tree", rev, "--", path]);
  const [, mode, sha] = /^(\d+) \w+ ([0-9a-f]+)\t/.exec(out) ?? [];
  return mode ? { mode, sha } : null;
}

const blob = (sha) => run(["cat-file", "blob", sha]);

/** { status, path } for each path `from`..`head` changes. Renames and copies aren't paired, so a new name is an add. */
function changes(from, head) {
  const parts = run(["diff", "--name-status", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", from, head, "--"]).split("\0");
  const list = [];
  for (let i = 0; i + 1 < parts.length; i += 2) list.push({ status: parts[i], path: parts[i + 1] });
  return list;
}

/** Every problem the range adds, as "<where>: <why>" lines. Throws on any git error. */
export function check(base, head) {
  const [b, h] = [commit(base), commit(head)];
  let from;
  try {
    from = run(["merge-base", b, h]).trim();
  } catch (error) {
    throw new Error(`no merge base of ${base} and ${head}: the history may be shallow (git fetch --unshallow) or unrelated (${error.message}).`);
  }
  const problems = [];
  const changed = changes(from, h);
  const files = changed.filter((c) => c.status === "A" && DECISION_FILE.test(c.path)).map((c) => c.path);
  for (const path of files) {
    const at = entry(h, path);
    if (!at) throw new Error(`${path} is listed as added but isn't at ${head}.`);
    const why = REGULAR.test(at.mode) ? fileProblem(blob(at.sha)) : `not a regular file (mode ${at.mode})`;
    if (why) problems.push(`${path}: ${why}`);
  }
  let rows = 0;
  for (const { path } of changed.filter((c) => c.status !== "D" && TABLE.test(c.path))) {
    const [was, now] = [entry(from, path), entry(h, path)];
    if (!now) throw new Error(`${path} is listed as changed but isn't at ${head}.`);
    if (!REGULAR.test(now.mode)) {
      problems.push(`${path}: not a regular file (mode ${now.mode})`);
      continue;
    }
    const added = addedRows(was && REGULAR.test(was.mode) ? blob(was.sha) : "", blob(now.sha));
    rows += added.length;
    for (const row of added) {
      const why = rowProblem(row);
      if (why) problems.push(`${path} row ${cells(row)[0] || JSON.stringify(row.slice(0, 60))}: ${why}`);
    }
  }
  return { problems, files: files.length, rows };
}

export function main(argv) {
  if (argv.length !== 2 || !argv.every((ref) => SAFE_REF.test(ref))) {
    console.error(USAGE);
    return 2;
  }
  let result;
  try {
    result = check(argv[0], argv[1]);
  } catch (error) {
    console.error(`Couldn't read the range: ${String(error.stderr || error.message).trim()}`);
    return 2;
  }
  const { problems, files, rows } = result;
  if (problems.length) {
    console.error(`A decision needs a PM or CTO sign-off (#1506):\n${problems.map((p) => `  ${p}`).join("\n")}`);
    return 1;
  }
  console.log(`Decision sign-off: ${files} added decision files and ${rows} added rows, each signed off by a PM or CTO.`);
  return 0;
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
