// Go AC discovery for red-on-main.mjs (#1214): reads Git's objects, runs no Go and evaluates no expression.
import { isUtf8 } from "node:buffer";
import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import { cannotRun } from "./red-on-main-tap.mjs";

const MAX_FILES = 10_000;
const MAX_LIST_BYTES = 16 * 1024 * 1024;
const MAX_BLOB_BYTES = 1024 * 1024;
const COMMAND_MS = 5_000;
const TOTAL_MS = 60_000;
const REASON = "Go AC tests aren't run yet (#1215)";
const NOT_PLAIN = "AC name not a plain literal";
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

/** The file's bytes, or why they can't be had. A symlink or submodule is never read. */
async function readFile(git, { mode, oid }, deadline) {
  const late = "timed out reading the Go file";
  const large = "Go file is over 1 MiB";
  if (!mode) return { reason: "could not read the Go file's Git entry" };
  if (mode === "120000") return { reason: "Go test file is a symlink" };
  if (!mode.startsWith("100")) return { reason: "Go test path is not a regular file" };
  const ms = () => Math.min(COMMAND_MS, deadline - performance.now());
  const size = await readGit(git, ["cat-file", "-s", oid], { maxBytes: 64, ms: ms() });
  const digits = /^(\d+)\n$/.exec(size.data.toString("latin1"))?.[1];
  if (size.error || !digits) return { reason: size.error === "timeout" ? late : "could not size the Go file" };
  if (Number(digits) > MAX_BLOB_BYTES) return { reason: large };
  const { data, error } = await readGit(git, ["cat-file", "blob", oid], { maxBytes: MAX_BLOB_BYTES, ms: ms() });
  if (error === "cut") return { reason: large };
  if (error || data.length !== Number(digits)) return { reason: error === "timeout" ? late : "could not read the Go file" };
  return { data };
}

// Comments, string and rune literals, words, then any other character. An opener with no end matches alone.
const TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|\/\*|"[^"\\\n]*(?:\\.[^"\\\n]*)*"|`[^`]*`|'[^'\\\n]*(?:\\.[^'\\\n]*)*'|[\w\x80-\xff]+|\S/g;
const UNENDED = new Set(["/*", '"', "`", "'"]);

/** The code's tokens without comments. It stops at an unended comment or literal and says so. */
function tokens(text) {
  const found = [];
  for (const [token] of text.matchAll(TOKEN)) {
    if (UNENDED.has(token)) return { found, broken: true };
    if (!token.startsWith("//") && !token.startsWith("/*")) found.push(token);
  }
  return { found, broken: false };
}

// A numeric escape (\x, \u, \U, octal) could spell an ID that the byte scan can't see.
const plain = (token = "") => token.startsWith("`") || (token.startsWith('"') && !(token.match(/\\./g) ?? []).some((e) => /[xuU0-7]/.test(e[1])));

/** Whether a name is not one plain literal: `t.Run`'s first argument, or a test function that spells an AC itself. */
function hasUnclearName(code) {
  return code.some((token, i) => {
    if (/^(?:Test|Fuzz)[\w\x80-\xff]*?AC_?\d+_\d+/.test(token)) return true;
    if (token !== "t" || code[i + 1] !== "." || code[i + 2] !== "Run" || code[i + 3] !== "(") return false;
    return !plain(code[i + 4]) || (code[i + 5] !== "," && code[i + 5] !== ")");
  });
}

/**
 * The row for a file's bytes, or null. IDs are only the literal bytes, never worked out. An unclear name counts only in
 * a file that holds `AC-<n>-<n>` or `AC_<n>_<n>` somewhere, so ordinary table-driven suites aren't flagged.
 */
function scan(data) {
  const text = data.toString("latin1");
  const ids = [...new Set(text.match(/AC-\d+-\d+/g))].join(", ") || "—";
  const { found, broken } = tokens(text);
  if (/AC-\d+-\d+|AC_\d+_\d+/.test(text) && hasUnclearName(found)) return { ids, reason: NOT_PLAIN };
  if (ids !== "—") return { ids, reason: REASON };
  return broken ? { ids, reason: "Go file could not be parsed" } : null;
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

/** Prints the Go table after the JS output, and says whether it had a row. Every row is cannot-run. */
export async function reportGoTests({ git, range, files, scope }) {
  const deadline = performance.now() + TOTAL_MS;
  const rows = [];
  const add = (ids, reason, path) => rows.push(`| ${ids} | ${cannotRun(reason)} | ${path} |`);
  if (scope) add("—", scope, `*_test.go in ${range.map((sha) => sha.slice(0, 12)).join("..")}`);
  for (const file of files) {
    let row;
    try {
      const { data, reason } = await readFile(git, file, deadline);
      row = data ? scan(data) : { ids: "—", reason };
    } catch {
      row = { ids: "—", reason: "could not read the Go file" };
    }
    if (row) add(row.ids, row.reason, displayPath(file.path));
  }
  if (!rows.length) return false;
  process.stdout.write(`\nGo AC discovery\n\n| AC | On main | Test file |\n| --- | --- | --- |\n${rows.join("\n")}\n`);
  return true;
}
