// Go AC discovery for red-on-main.mjs (#1214): reads Git's objects, runs no Go and evaluates no expression.
import { isUtf8 } from "node:buffer";
import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import { AC_PATTERN, facts, scan } from "./red-on-main-go-shape.mjs";
import { cannotRun } from "./red-on-main-tap.mjs";

const MAX_FILES = 10_000;
const MAX_LIST_BYTES = 16 * 1024 * 1024;
const MAX_BLOB_BYTES = 1024 * 1024;
const COMMAND_MS = 5_000;
const TOTAL_MS = 60_000;
export const MAX_READ_BYTES = 64 * 1024 * 1024; // all blobs read together: the changed files and their folders' tests
const LIST_ERRORS = { timeout: "timed out listing Go test files", cut: "Go test file list was cut", failed: "could not list Go test files" };

let running = null; // the Git child in progress, so a signal can stop it

function kill(child) {
  try {
    if (process.platform === "win32") child.kill("SIGKILL");
    else process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if (error.code !== "ESRCH") throw error; // already gone
  }
}

/** Kills the Git child in progress and calls `then` once it is reaped; false when none is running. */
export function stopGo(then) {
  if (!running) return false;
  running.once("close", then);
  kill(running);
  return true;
}

/** One bounded, streamed Git read. A failed read keeps the bytes that arrived: `error` is timeout, cut or failed. */
function readGit({ top, env }, args, { maxBytes, maxNuls = Infinity, ms = COMMAND_MS }) {
  if (ms <= 0) return Promise.resolve({ data: Buffer.alloc(0), error: "timeout" });
  return new Promise((resolve) => {
    const child = spawn("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], {
      cwd: top, env, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "ignore"],
    });
    if (child.pid) running = child;
    const chunks = [];
    let bytes = 0;
    let nuls = 0;
    let error = null;
    const stop = (why) => {
      error ??= why;
      if (child.pid) kill(child);
    };
    const timer = setTimeout(() => stop("timeout"), ms);
    child.on("error", () => stop("failed"));
    child.stdout.on("data", (chunk) => {
      if (error) return;
      const kept = chunk.subarray(0, maxBytes - bytes);
      chunks.push(kept);
      bytes += kept.length;
      for (let i = kept.indexOf(0); i !== -1 && maxNuls !== Infinity; i = kept.indexOf(0, i + 1)) nuls++;
      if (kept.length < chunk.length || nuls > maxNuls) stop("cut");
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      running = null;
      resolve({ data: Buffer.concat(chunks), error: error ?? (code === 0 ? null : "failed") });
    });
  });
}

/** The complete records of one listing: `[path]`, or with `--raw` `[metadata, path]`. */
async function list(git, range, format, fields) {
  const args = ["diff", "--no-renames", "--no-ext-diff", "--no-textconv", "--ignore-submodules=none", "--diff-filter=AMT",
    "-z", ...format, ...range, "--", "*_test.go"];
  const { data, error } = await readGit(git, args, { maxBytes: MAX_LIST_BYTES, maxNuls: MAX_FILES * fields });
  const parts = [];
  let start = 0;
  for (let end = data.indexOf(0); end !== -1; start = end + 1, end = data.indexOf(0, start)) parts.push(data.subarray(start, end));
  const records = [];
  let bad = start < data.length || parts.length % fields !== 0;
  for (let i = 0; i + fields <= parts.length && records.length < MAX_FILES; i += fields) {
    const path = parts[i + fields - 1];
    const meta = fields === 2 ? /^:\d{6} (\d{6}) [a-f0-9]+ ([a-f0-9]{40,64}) [AMT]$/.exec(parts[i].toString("latin1")) : [];
    if (!meta || !path.toString("latin1").endsWith("_test.go")) {
      bad = true;
      break;
    }
    records.push({ path, mode: meta[1], oid: meta[2] });
  }
  return { records, error: error ?? (bad ? "failed" : null) };
}

/**
 * Lists the changed Go test files, before and apart from the JS diff. Two listings back each other up: the names, then
 * their modes and objects. Null when there is none; `scope` is set when neither listing is complete.
 */
export async function findGoTests({ top, env, mergeBase, headSha }) {
  const git = { top, env };
  const range = [mergeBase, headSha];
  const found = { git, range, files: [], scope: null };
  try {
    const names = await list(git, range, ["--name-only"], 1);
    if (!names.error && !names.records.length) return null;
    const raw = await list(git, range, ["--raw", "--no-abbrev"], 2);
    const files = new Map([...names.records, ...raw.records].map((file) => [file.path.toString("latin1"), file]));
    found.files = [...files.values()];
    if (names.error && raw.error) found.scope = LIST_ERRORS[names.error === "cut" ? "cut" : raw.error];
  } catch {
    found.scope = LIST_ERRORS.failed; // spawn can throw at once; the JS run must still happen
  }
  return found.files.length || found.scope ? found : null;
}

/** The file's bytes, or why they can't be had. A symlink or submodule is never read, nor anything past the budget. */
async function readFile(git, { mode, oid }, deadline, budget) {
  const late = "timed out reading the Go file";
  const large = "Go file is over 1 MiB";
  if (!mode) return { reason: "could not read the Go file's Git entry" };
  if (mode === "120000") return { reason: "Go test file is a symlink" };
  if (!mode.startsWith("100")) return { reason: "Go test path is not a regular file" };
  if (budget.over) return { reason: "over the read cap" };
  const ms = () => Math.min(COMMAND_MS, deadline - performance.now());
  const size = await readGit(git, ["cat-file", "-s", oid], { maxBytes: 64, ms: ms() });
  const digits = /^(\d+)\n$/.exec(size.data.toString("latin1"))?.[1];
  if (size.error || !digits) return { reason: size.error === "timeout" ? late : "could not size the Go file" };
  if (Number(digits) > MAX_BLOB_BYTES) return { reason: large };
  budget.over ||= Number(digits) > budget.left;
  if (budget.over) return { reason: "over the read cap" };
  budget.left -= Number(digits);
  const { data, error } = await readGit(git, ["cat-file", "blob", oid], { maxBytes: MAX_BLOB_BYTES, ms: ms() });
  if (error === "cut") return { reason: large };
  if (error || data.length !== Number(digits)) return { reason: error === "timeout" ? late : "could not read the Go file" };
  return { data };
}

/** A Git path as one table cell: control and invalid bytes show as \xHH, so no two paths look alike. */
function displayPath(path) {
  const hex = (bytes) => Array.from(bytes, (byte) => `\\x${byte.toString(16).toUpperCase().padStart(2, "0")}`).join("");
  const units = /[\xc2-\xdf][\x80-\xbf]|[\xe0-\xef][\x80-\xbf]{2}|[\xf0-\xf4][\x80-\xbf]{3}|[\x00-\x1f\x7f-\xff]/g;
  return path.toString("latin1").replace(/[\\|`<>&*[\]~]/g, "\\$&").replace(units, (part) => {
    const bytes = Buffer.from(part, "latin1");
    const text = bytes.toString("utf8");
    return isUtf8(bytes) && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text) ? text : hex(bytes);
  });
}

const NO_FOLDER = { harness: false, unread: false, tops: new Map() };
const folderOf = (path) => path.toString("latin1").slice(0, Math.max(0, path.lastIndexOf(0x2f)));

/** What the test files of one folder at the head say: { harness, unread, tops }. One it can't read leaves `unread`. */
async function readFolder(git, head, dir, { known, read, deadline }) {
  const folder = { ...NO_FOLDER, tops: new Map() };
  const name = Buffer.from(dir, "latin1");
  const args = ["--literal-pathspecs", "ls-tree", "-z", "--full-tree", head, ...(dir ? ["--", `${name.toString("utf8")}/`] : [])];
  const limits = { maxBytes: MAX_LIST_BYTES, maxNuls: MAX_FILES, ms: Math.min(COMMAND_MS, deadline - performance.now()) };
  const { data, error } = isUtf8(name) ? await readGit(git, args, limits) : { error: "failed" };
  if (error) return { ...folder, unread: true };
  for (let start = 0, end = data.indexOf(0); end !== -1; start = end + 1, end = data.indexOf(0, start)) {
    const record = data.subarray(start, end);
    const tab = record.indexOf(9);
    const meta = /^(\d{6}) (blob|tree|commit) ([a-f0-9]{40,64})$/.exec(record.subarray(0, tab).toString("latin1"));
    const path = record.subarray(tab + 1);
    if (!meta) return { ...folder, unread: true };
    if (meta[2] !== "blob" || !path.toString("latin1").endsWith("_test.go")) continue;
    const got = known.get(path.toString("latin1")) ?? (await read({ path, mode: meta[1], oid: meta[3] }));
    const found = got.data ? facts(got.data.toString("latin1")) : { unread: true, tops: [] };
    folder.unread ||= Boolean(found.unread);
    folder.harness ||= found.harness;
    for (const top of found.tops) folder.tops.set(top, (folder.tops.get(top) ?? 0) + 1);
  }
  return folder;
}

/** Prints the Go table after the JS output; true when it had a row. Past `cap`, reading stops and it is one row. */
export async function reportGoTests({ git, range, files, scope }, { cap = MAX_READ_BYTES } = {}) {
  const deadline = performance.now() + TOTAL_MS;
  const budget = { left: cap, over: false };
  const read = (file) => readFile(git, file, deadline, budget).catch(() => ({ reason: "could not read the Go file" }));
  const rows = [];
  const add = (ids, reason, path) => rows.push(`| ${ids} | ${cannotRun(reason)} | ${path} |`);
  const where = `*_test.go in ${range.map((sha) => sha.slice(0, 12)).join("..")}`;
  if (scope) add("—", scope, where);
  const heads = [];
  for (const file of files) heads.push({ file, ...(await read(file)) });
  const known = new Map(heads.map((h) => [h.file.path.toString("latin1"), h]));
  const folders = new Map();
  for (const { file, data } of heads) {
    const dir = folderOf(file.path);
    if (data && !budget.over && !folders.has(dir) && AC_PATTERN.test(data.toString("latin1"))) folders.set(dir, await readFolder(git, range[1], dir, { known, read, deadline }));
  }
  for (const { file, data, reason } of budget.over ? [] : heads) {
    const found = data ? scan(data.toString("latin1"), file.path.toString("latin1"), folders.get(folderOf(file.path)) ?? NO_FOLDER) : [{ ids: "—", reason }];
    for (const row of found) add(row.ids, row.reason, displayPath(file.path));
  }
  if (budget.over) rows.splice(0, rows.length, `| — | ${cannotRun(`Go files to read pass the ${cap}-byte read cap`)} | ${where} |`);
  if (!rows.length) return false;
  process.stdout.write(`\nGo AC discovery\n\n| AC | On main | Test file |\n| --- | --- | --- |\n${rows.join("\n")}\n`);
  return true;
}
