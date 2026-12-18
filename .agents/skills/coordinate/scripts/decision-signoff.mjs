#!/usr/bin/env node
// The decision sign-off check (#1506): a builder never decides. Every decision a range adds names the PM or CTO session
// that made it.
//   node decision-signoff.mjs <base> <head>
// It reads this checkout's git between the merge base of <base> and <head>, and <head>. It checks every file the range
// adds under `docs/decisions/` (any case; a rename or copy that lands a new path counts as added) and every table row
// it adds to `docs/decisions.md` (any case). A deleted or changed existing file, and an existing row, are never judged.
// - A file passes when it's a regular `.md` file (a symlink or any other file fails) with one
//   `- **Signed off:** PM <session>` or `- **Signed off:** CTO <session>` line after its `- **Originator:**` line. A
//   line in an HTML comment or a fenced code block doesn't count: a reader can't see it.
// - A row passes when it has its table header's number of cells and its last cell (Originator) ends with
//   `· Signed off: PM <session>` or `· Signed off: CTO <session>`. A row is a line GFM renders as one at <head>, whose
//   exact text isn't at the merge base, so an edited row counts as added. A table starts at a `#` header, and every
//   line after its delimiter row up to a blank line is a row; any other added line with an unescaped pipe (a table
//   with no outer pipes, one in a blockquote, prose) is a row with no header, and fails.
// - `docs` or `docs/decisions` turned into a symlink or anything but a folder fails.
// - Who may sign (#2390) comes from who-decides.mjs, which reads the table the PM reads: a decision whose Originator is
//   the owner's alone (person, no AI pick) may be signed by either. An AI pick of a CTO kind (architecture, scope,
//   design, security, technology) needs CTO; of an owner kind (go-live, data-restore, money...) fails whoever signs;
//   with no kind, a PM sign-off fails. A file names its kind on one `- **Kind:** <kind>` line, a row with a
//   ` · Kind: <kind>` part in its last cell.
// The role is exactly `PM` or `CTO`. The session is one token, with no spaces, that doesn't name a builder (no "build" in
// it, any case). Spaces between the parts and one trailing period are allowed. Anything else fails.
// It reads only through git, with no hooks, textconv or attributes, and runs nothing from the range.
// Exit 0: every added decision is signed off. 1: one isn't, named on stderr. 2: a usage error, a ref that isn't a
// commit, no merge base (a shallow-history gap) or any git error. Never a pass.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkoutRoot, git } from "./pr-size-trust.mjs";
import { authorityProblem } from "./who-decides.mjs";

const SAFE_REF = /^(?!-)[\w./@^~-]+$/;
const USAGE = "Usage: decision-signoff.mjs <base> <head>, two commits in this checkout, such as origin/main HEAD";
const TABLE = /^docs\/decisions\.md$/i;
const DECISION_DIR = /^docs\/decisions\//i;
const MARKDOWN = /\.md$/i;
const FOLDERS = /^docs(?:\/decisions)?$/i;
const ORIGINATOR = /^- \*\*Originator:\*\*(.*)$/;
const KIND_LINE = /^- \*\*Kind:\*\*(.*)$/;
// One kind, in backticks or not, with at most one period.
const KIND = /^[ \t]*`?([a-z][a-z-]*)`?[ \t]*\.?[ \t]*$/;
const SIGN_OFF_LINE = /^- \*\*Signed off:\*\*(.*)$/;
// The cell's own text, or the end of it after " · ".
const SIGN_OFF_CELL = /(?:^|·)[ \t]*Signed off:(.*)$/;
// The part after "Signed off:": the role, one session token, then at most one period.
const SIGNER = /^[ \t]*(\S+)(?:[ \t]+(\S+?))?[ \t]*\.?[ \t]*$/;
const ROLES = new Set(["PM", "CTO"]);
const REGULAR = /^100(?:644|755)$/;

/** True when a GitHub file list ({ filename, previous_filename }) touches docs, docs/decisions.md or docs/decisions/. */
export const touchesDecisions = (files) => files.some((f) => [f.filename, f.previous_filename]
  .some((path) => path && (TABLE.test(path) || DECISION_DIR.test(path) || FOLDERS.test(path))));

// A decision file by its id, as AGENTS.md rule 4 cites it (`decision <issue>-<n>`).
const DECISION_FILE = /^docs\/decisions\/(\d+-\d+)\.md$/;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** True when `body` cites exactly `id`: a cite of id 2562-1 never matches 2562-10 or 12562-1. */
export function cites(body, id) {
  return new RegExp(`(?:\\bdecision\\s+|docs/decisions/)${escape(id)}(?![\\d-])`, "i").test(body);
}

/** The decision ids that changed paths add, edit or remove, in order and once each. */
export function decisionIds(paths) {
  return [...new Set(paths.map((p) => DECISION_FILE.exec(p)?.[1]).filter(Boolean))];
}

/** #2482, rule 4's guard: one problem per decision file a pull request changes whose exact id its body doesn't cite. */
export function citationProblems(body, files) {
  const text = typeof body === "string" ? body : "";
  return decisionIds(files.map((f) => f.filename)).filter((id) => !cites(text, id))
    .map((id) => `The description changes docs/decisions/${id}.md but doesn't cite it: add \`decision ${id}\` (AGENTS.md rule 4, #2482).`);
}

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
export function shown(text) {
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
  const kinds = lines.map((line) => KIND_LINE.exec(line)).filter(Boolean);
  if (kinds.length > 1) return `${kinds.length} Kind lines; a decision has one`;
  const kind = kinds.length ? KIND.exec(kinds[0][1])?.[1] : undefined;
  if (kinds.length && !kind) return "its Kind line isn't one kind from who-decides.md";
  return signerProblem(signed[0].m[1]) ?? authorityProblem({ kind, role: SIGNER.exec(signed[0].m[1])[1], originator: ORIGINATOR.exec(lines[originator])[1] });
}

const isBlank = (line) => !line.trim();
// A delimiter row, with or without outer pipes, as GFM reads one.
const isSeparator = (line) => line.includes("|") && line.includes("-") && /^[\s:|-]+$/.test(line);
// A decisions table's header: its first cell is `#`, as in both formats, and a delimiter row follows it.
const isHeader = (line, next) => /^\s*\|?\s*#\s*\|/.test(line) && next !== undefined && isSeparator(next);
// A pipe no backslash escapes. Outside a `#` table, any line with one may render as a row (a table with no outer pipes,
// one in a blockquote), so it's judged as a row with no header, and fails.
const PIPE = /(?<!\\)\|/;
// A cell ends at a pipe that no backslash escapes.
const cells = (line) => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim());

/** The rows in `lines`, as GFM renders them: { i, columns }. A table starts at a `#` header and its delimiter row
 * outside a table, and runs to the next blank line: every line in it is a row, a later delimiter row or a line with no
 * leading pipe included. Any other line with an unescaped pipe is a row with no header (columns 0). */
function rowsOf(lines) {
  const rows = [];
  let columns = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isBlank(line)) columns = 0;
    else if (columns) rows.push({ i, columns });
    else if (isHeader(line, lines[i + 1])) (columns = cells(line).length), i++;
    else if (PIPE.test(line)) rows.push({ i, columns: 0 });
  }
  return rows;
}

/** { line, columns } for each row in `head` text whose exact line isn't in `base` text, counted line by line, so a
 * repeated row counts each time. `columns` is its table's header count, or 0 when it has no header. */
export function addedRows(base, head) {
  const seen = new Map();
  for (const line of String(base).split(/\r?\n/)) seen.set(line, (seen.get(line) ?? 0) + 1);
  const lines = String(head).split(/\r?\n/);
  const fresh = lines.map((line) => {
    const left = seen.get(line) ?? 0;
    if (left > 0) seen.set(line, left - 1);
    return left === 0;
  });
  return rowsOf(lines).filter(({ i }) => fresh[i]).map(({ i, columns }) => ({ line: lines[i], columns }));
}

/** A row's first cell when it holds a letter or digit, else the start of the line, quoted. */
const rowName = (line) => {
  const first = cells(line)[0];
  return /[\p{L}\p{N}]/u.test(first) ? first : JSON.stringify(line.slice(0, 60));
};

/** Null when a table row has its header's cells and its last cell ends with a sign-off its kind allows; otherwise why
 * not. */
export function rowProblem({ line, columns }) {
  const row = cells(line);
  if (!columns) return "it isn't under a table header";
  if (row.length !== columns) return `it has ${row.length} cells, and its header has ${columns}`;
  const m = SIGN_OFF_CELL.exec(row.at(-1));
  if (!m) return "its last cell doesn't end with `· Signed off: PM <session>` or `· Signed off: CTO <session>`";
  const parts = row.at(-1).slice(0, m.index).split("·");
  const kind = parts.map((part) => /^\s*Kind:(.*)$/.exec(part)?.[1]).find((k) => k !== undefined);
  if (kind !== undefined && !KIND.test(kind)) return "its Kind part isn't one kind from who-decides.md";
  return signerProblem(m[1]) ?? authorityProblem({ kind: kind && KIND.exec(kind)[1], role: SIGNER.exec(m[1])[1], originator: parts[0] });
}

const run = (args) => git(args, { cwd: checkoutRoot() });

function commit(ref) {
  try {
    return run(["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`]).trim();
  } catch (error) {
    throw new Error(`${ref} isn't a commit in this checkout (${error.message}).`);
  }
}

const blob = (sha) => run(["cat-file", "blob", sha]);

/** { status, path, oldMode, mode, oldSha, sha } for each path `from`..`head` changes, from `git diff --raw`. Renames
 * and copies aren't paired, so a new name is an add. */
function changes(from, head) {
  const parts = run(["diff", "--raw", "-z", "--no-abbrev", "--no-renames", "--no-ext-diff", "--no-textconv", from, head, "--"]).split("\0");
  const list = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [, oldMode, mode, oldSha, sha, status] = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])$/.exec(parts[i]) ?? [];
    if (!status) throw new Error(`git diff --raw gave a line it can't read: ${JSON.stringify(parts[i])}`);
    list.push({ status, path: parts[i + 1], oldMode, mode, oldSha, sha });
  }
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
  // A link or submodule at docs or docs/decisions would land files git lists under another path. Trees never show
  // in --raw, so any add or type change at those paths is one.
  for (const { path, mode } of changed.filter((c) => ["A", "T"].includes(c.status) && FOLDERS.test(c.path))) {
    problems.push(`${path}: ${mode === "120000" ? "a symlink" : `not a folder (mode ${mode})`} where the decisions folder goes`);
  }
  // A type change (T) to a new kind of file under docs/decisions/ lands a new file too.
  const files = changed.filter((c) => ["A", "T"].includes(c.status) && DECISION_DIR.test(c.path));
  for (const { path, mode, sha } of files) {
    const why = mode === "120000" ? "a symlink" : !REGULAR.test(mode) ? `not a regular file (mode ${mode})`
      : !MARKDOWN.test(path) ? "not a .md file" : fileProblem(blob(sha));
    if (why) problems.push(`${path}: ${why}`);
  }
  let rows = 0;
  for (const { path, status, oldMode, mode, oldSha, sha } of changed.filter((c) => c.status !== "D" && TABLE.test(c.path))) {
    if (!REGULAR.test(mode)) {
      problems.push(`${path}: not a regular file (mode ${mode})`);
      continue;
    }
    const added = addedRows(status === "M" && REGULAR.test(oldMode) ? blob(oldSha) : "", blob(sha));
    rows += added.length;
    for (const row of added) {
      const why = rowProblem(row);
      if (why) problems.push(`${path} row ${rowName(row.line)}: ${why}`);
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
    console.error(`A decision needs a PM or CTO sign-off its kind allows (#1506, #2390):\n${problems.map((p) => `  ${p}`).join("\n")}`);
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
