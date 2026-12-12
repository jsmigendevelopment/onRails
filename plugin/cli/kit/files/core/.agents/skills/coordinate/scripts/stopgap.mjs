#!/usr/bin/env node
// Stopgaps (#1781): a temporary gate ("park every PR until ...") is a row with an end check, never only a comment.
//   node stopgap.mjs add --id <id> --why <text> --until <command> [--by <who>]
//   node stopgap.mjs list | check | retire --id <id>   (all take [--root <dir>])
// The rows live in the tracked table docs/stopgaps.md. `check` runs each open row's end command (60 s limit, `--limit-ms` can only
// shorten it; run from the repo root) and marks the rows whose command exits 0 retired. A failing or timed-out check leaves the row open.
// Exit 0 = done, 2 = bad usage, an unreadable table, or (for `check`) a table that differs from the one committed at HEAD.
// Nothing is run or written on exit 2. The commands in the table are run, so `check` runs only committed rows.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const OWN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const TABLE = join("docs", "stopgaps.md");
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

/** The rows of the table, or a Usage error when a row is malformed. */
export function readRows(root) {
  const path = join(root, TABLE);
  if (!existsSync(path)) return [];
  const rows = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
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

/** Run one end check. True only on exit 0; a timeout, a signal or a missing shell is a fail. */
function passes(command, root, limit) {
  // suspicious-code-allow dynamic-exec: runs a row of docs/stopgaps.md only when check found the table committed at HEAD; rows come from `add`, which refuses control characters; no GitHub text reaches it; time-limited https://github.com/jsmigendevelopment/onRails/issues/1781#issuecomment-7652718898
  const r = spawnSync(command, { cwd: root, shell: true, stdio: "ignore", timeout: limit });
  return r.status === 0 && !r.error;
}

/** Usage error unless the table in the working tree is byte for byte the one committed at HEAD (no table at all is fine). */
function requireCommitted(root) {
  const path = join(root, TABLE);
  if (!existsSync(path)) return;
  const head = spawnSync("git", ["-C", root, "show", `HEAD:./${TABLE.split("\\").join("/")}`], { stdio: ["ignore", "pipe", "ignore"] });
  if (head.status !== 0 || !head.stdout.equals(readFileSync(path))) {
    fail(`${TABLE} is not committed as it stands (untracked, changed or outside git): commit the row after \`add\`, then run check again. No row was run.`);
  }
}

function check(root, limit = LIMIT_MS) {
  requireCommitted(root);
  const rows = readRows(root);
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
  return fail("usage: stopgap.mjs add --id <id> --why <text> --until <command> | list | check | retire --id <id>");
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
