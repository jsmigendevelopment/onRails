#!/usr/bin/env node
// Stopgaps (#1781): a temporary gate ("park every PR until ...") is a row with an end check, never only a comment.
//   node stopgap.mjs add --id <id> --why <text> --until "node <repo script>.mjs [args]" [--by <who>]
//   node stopgap.mjs list | check | retire --id <id>   (all take [--root <dir>])
// The rows live in the tracked table docs/stopgaps.md. An end check is only `node <path> [args]`: <path> a repo-relative .mjs
// file tracked at HEAD and unchanged, each arg of [A-Za-z0-9._/:=@#-]. It runs with no shell, so a row can only start a
// script the repo's own checks read. `check` parses the rows committed at HEAD, runs each open row's script (60 s limit,
// `--limit-ms` can only shorten it; from the repo root) and marks the rows whose script exits 0 retired. A failing or
// timed-out check leaves the row open. Exit 0 = done, 2 = bad usage, an unreadable table, or (for `check`) a table not
// committed as it stands or a row of any other form. Nothing is run or written on exit 2.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const OWN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const TABLE = "docs/stopgaps.md";
const LIMIT_MS = 60000;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const COLUMNS = ["id", "why", "added by", "added at", "end check", "status"];
const HEADER = `# Stopgaps

A temporary gate is a row here, with the command that ends it. A gate with no row is not a gate. Each sweep runs
\`node .agents/skills/coordinate/scripts/stopgap.mjs check\`; a row whose command exits 0 is retired. Edit it only
with \`stopgap.mjs\`.

| ${COLUMNS.join(" | ")} |
| ${COLUMNS.map(() => "---").join(" | ")} |
`;

class Usage extends Error {}
const fail = (message) => {
  throw new Usage(message);
};

const escapeCell = (text) => text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");

/** Split one table line into cells, honouring `\|` and `\\`. */
function cells(line) {
  const out = [];
  let cell = "";
  const text = line.trim().slice(1);
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\" && i + 1 < text.length) cell += text[++i];
    else if (text[i] === "|") {
      out.push(cell.trim());
      cell = "";
    } else cell += text[i];
  }
  return out;
}

/** The rows of the table in the working tree, or a Usage error when a row is malformed. */
export function readRows(root) {
  const path = join(root, TABLE);
  return existsSync(path) ? parseRows(readFileSync(path, "utf8")) : [];
}

function parseRows(text) {
  const rows = [];
  for (const line of text.split("\n")) {
    if (!line.trim().startsWith("|")) continue;
    const c = cells(line);
    if (c.join("|") === COLUMNS.join("|") || (c.length === COLUMNS.length && c.every((cell) => /^-+$/.test(cell)))) continue;
    if (c.length !== COLUMNS.length || !ID.test(c[0])) fail(`${TABLE} has a malformed row: ${line.slice(0, 80)}`);
    rows.push(Object.fromEntries(COLUMNS.map((name, i) => [name, c[i]])));
  }
  return rows;
}

/** Write the table through a temp file, so a failed write never leaves half a table. */
function writeRows(root, rows) {
  const lines = rows.map((r) => `| ${COLUMNS.map((name) => escapeCell(r[name])).join(" | ")} |`);
  const path = join(root, TABLE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, HEADER + lines.join("\n") + (lines.length ? "\n" : ""));
  renameSync(`${path}.tmp`, path);
}

const now = () => new Date(process.env.ONRAILS_NOW || Date.now());

/** "5m", "3h" or "2d" since an ISO time. */
export function age(since, at = now()) {
  const ms = at - new Date(since);
  if (!Number.isFinite(ms) || ms < 0) return "0m";
  const minutes = Math.floor(ms / 60000);
  if (minutes < 60) return `${minutes}m`;
  return minutes < 2880 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}

const isOpen = (row) => !row.status.startsWith("retired");

/** Parse `--name value` pairs. A flag with no value, or one not in `allowed`, is a usage error. */
function flags(args, allowed) {
  const out = {};
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i]?.replace(/^--/, "");
    if (!args[i]?.startsWith("--") || !allowed.includes(name)) fail(`unknown argument ${args[i]}`);
    if (args[i + 1] === undefined || args[i + 1].startsWith("--")) fail(`--${name} needs a value`);
    out[name] = args[i + 1];
  }
  return out;
}

const oneLine = (name, text) => {
  if (!text?.trim()) fail(`--${name} is required`);
  if (/\p{Cc}/u.test(text) || text.length > 1000) fail(`--${name} must be one line of at most 1000 characters, with no control character`);
  return text.trim();
};

function add(root, a) {
  const id = oneLine("id", a.id);
  if (!ID.test(id)) fail("--id is lowercase letters, digits and hyphens");
  if (id === COLUMNS[0]) fail(`--id ${id} is reserved: it names the table's header column`);
  const row = { id, why: oneLine("why", a.why), "added by": oneLine("by", a.by ?? "coordinator"), "added at": now().toISOString(), "end check": oneLine("until", a.until), status: "open" };
  const problem = endCheckProblem(root, row["end check"]);
  if (problem) fail(`--until ${problem}`);
  const rows = readRows(root);
  if (rows.some((r) => r.id === id)) fail(`stopgap ${id} already exists`);
  writeRows(root, [...rows, row]);
  return [`stopgap ${id} added: ends when \`${row["end check"]}\` exits 0`];
}

const list = (root) => readRows(root).map((r) => `stopgap ${r.id} ${isOpen(r) ? `open ${age(r["added at"])}` : r.status} · ${r.why} · ends when \`${r["end check"]}\` exits 0`);

function retire(root, a) {
  const id = oneLine("id", a.id);
  const rows = readRows(root);
  const row = rows.find((r) => r.id === id);
  if (!row) fail(`no stopgap ${id}`);
  if (isOpen(row)) row.status = `retired ${now().toISOString()} by hand`;
  writeRows(root, rows);
  return [`stopgap ${id} retired`];
}

// Git reads these to pick another repo, index or object store; a hook sets GIT_DIR. Git here always reads `root` itself.
// An undefined value leaves the name out of the child's environment.
const GIT_LOCATION = Object.fromEntries(
  ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR", "GIT_ALTERNATE_OBJECT_DIRECTORIES"].map((name) => [name, undefined]),
);

/** Git's stdout run at `root` with the location variables removed, or null when git fails. */
function git(root, args) {
  try {
    const out = execFileSync("git", args, { cwd: root, env: { ...process.env, ...GIT_LOCATION }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return out;
  } catch {
    // Not a repo, no HEAD, no such path: every caller reads null as "not committed" and refuses.
    return null;
  }
}

/** The blob id of `path` at HEAD when it is a regular file there (a symlink is not), else null. */
function blobAtHead(root, path) {
  const entry = /^100(?:644|755) blob ([0-9a-f]+)\t([^\0]*)\0$/.exec(git(root, ["ls-tree", "-z", "HEAD", "--", path]) ?? "");
  return entry && entry[2] === path ? entry[1] : null;
}

const unchanged = (root, path) => git(root, ["status", "--porcelain", "--untracked-files=all", "--", path]) === "";

const ARG = /^[A-Za-z0-9._/:=@#-]+$/;
const SEGMENT = /^[A-Za-z0-9._][A-Za-z0-9._-]*$/;

/** Why `command` can't be an end check, or null when it is `node <repo .mjs tracked at HEAD, unchanged> [args]`. */
function endCheckProblem(root, command) {
  const [node, path, ...args] = command.split(" ");
  if (node !== "node" || !path) return "must be `node <repo script>.mjs [args]`, one space apart";
  const segments = path.split("/");
  if (!path.endsWith(".mjs") || segments.some((s) => !SEGMENT.test(s) || s === "." || s === "..")) {
    return `script ${JSON.stringify(path)} must be a repo-relative .mjs path, with no . or .. part`;
  }
  if (!args.every((arg) => ARG.test(arg))) return "arguments use only A-Z a-z 0-9 . _ / : = @ # -, one space apart";
  if (!blobAtHead(root, path)) return `script ${path} must be a file tracked at HEAD, not a symlink`;
  if (!unchanged(root, path)) return `script ${path} has changes not committed at HEAD`;
  return null;
}

/** Run one end check: its script under this node, no shell. True only on exit 0; a timeout or a signal is a fail. */
function passes(command, root, limit) {
  const [, path, ...args] = command.split(" ");
  const r = spawnSync(process.execPath, [path, ...args], { cwd: root, shell: false, stdio: "ignore", timeout: limit });
  return r.status === 0 && !r.error;
}

/** The rows committed at HEAD. Usage error when root isn't the top of a repo, or git reports the table changed or untracked. */
function committedRows(root) {
  const top = git(root, ["rev-parse", "--show-toplevel"])?.trim();
  if (!top || realpathSync(top) !== realpathSync(root)) fail(`${root} is not the top folder of a git checkout. No row was run.`);
  const blob = blobAtHead(root, TABLE);
  if (!unchanged(root, TABLE) || (!blob && existsSync(join(root, TABLE)))) {
    fail(`${TABLE} is not committed as it stands (untracked, changed, staged or a symlink): commit the row after \`add\`, then run check again. No row was run.`);
  }
  return blob ? parseRows(git(root, ["cat-file", "blob", blob]) ?? fail(`${TABLE} could not be read from HEAD. No row was run.`)) : [];
}

function check(root, limit = LIMIT_MS) {
  const rows = committedRows(root);
  const refused = rows.filter(isOpen).flatMap((row) => {
    const problem = endCheckProblem(root, row["end check"]);
    return problem ? [`stopgap ${row.id} refused: its end check ${problem}.`] : [];
  });
  if (refused.length) fail(`${refused.join("\n")}\nNo row was run, and every row stays open.`);
  const lines = [];
  let changed = false;
  for (const row of rows.filter(isOpen)) {
    if (passes(row["end check"], root, limit)) {
      changed = true;
      row.status = `retired ${now().toISOString()} check passed`;
      lines.push(`stopgap ${row.id} retired: check passed`);
    } else lines.push(`stopgap ${row.id} open ${age(row["added at"])}`);
  }
  if (changed) writeRows(root, rows);
  return lines;
}

/** Run a command; returns the lines to print. Throws Usage on bad input. */
export function run(argv) {
  const [command, ...rest] = argv;
  const a = flags(rest, ["id", "why", "until", "by", "root", "limit-ms"]);
  const root = a.root ? resolve(a.root) : OWN_ROOT;
  if (command === "add") return add(root, a);
  if (command === "list") return list(root);
  if (command === "check") return check(root, Math.min(Number(a["limit-ms"]) || LIMIT_MS, LIMIT_MS));
  if (command === "retire") return retire(root, a);
  return fail('usage: stopgap.mjs add --id <id> --why <text> --until "node <repo script>.mjs [args]" | list | check | retire --id <id>');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const lines = run(process.argv.slice(2));
    if (lines.length) console.log(lines.join("\n"));
  } catch (error) {
    if (!(error instanceof Usage)) throw error;
    console.error(error.message);
    process.exitCode = 2;
  }
}
