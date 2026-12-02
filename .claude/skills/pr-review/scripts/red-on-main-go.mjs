// Go discovery reads Git objects only. It has its own bounds and prints after the JS result.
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
const CUT = "Go test file list was cut";
const LIST_FAILED = "could not list Go test files";
const FAILED = { error: LIST_FAILED };
const GIT_CONFIG = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];

function readGit(git, args, { input, maxBytes, maxRecords = Infinity }) {
  const remaining = Math.min(git.commandMs, git.deadline - performance.now());
  if (remaining <= 0) return Promise.resolve(FAILED);
  return new Promise((resolve) => {
    const child = spawn("git", [...GIT_CONFIG, ...args], {
      cwd: git.top, env: git.env, detached: process.platform !== "win32",
      stdio: [input ? "pipe" : "ignore", "pipe", "ignore"],
    });
    git.onChild(child.pid ? child : null);
    const chunks = [];
    let bytes = 0;
    let records = 0;
    let error;
    const stop = (reason) => {
      if (error) return;
      error = reason;
      if (child.pid) git.killTree(child);
    };
    const timer = setTimeout(() => stop(LIST_FAILED), remaining);
    child.on("error", () => stop(LIST_FAILED));
    child.stdout.on("data", (chunk) => {
      if (error) return;
      bytes += chunk.length;
      if (bytes > maxBytes) return stop(CUT);
      if (maxRecords !== Infinity) {
        for (let i = chunk.indexOf(0); i !== -1; i = chunk.indexOf(0, i + 1)) {
          if (++records > maxRecords) return stop(CUT);
        }
      }
      chunks.push(chunk);
    });
    if (input) {
      child.stdin.on("error", () => stop(LIST_FAILED));
      child.stdin.end(input);
    }
    child.once("close", (code) => {
      clearTimeout(timer);
      git.onChild(null);
      if (code !== 0 || error) resolve(error === CUT ? { error } : FAILED);
      else resolve({ data: Buffer.concat(chunks, bytes) });
    });
  });
}

async function listPaths(git, mergeBase, headSha, maxFiles) {
  // Hold the bounded list until Git closes so a cut list cannot produce partial file results.
  const args = ["diff", "--no-renames", "--no-ext-diff", "--no-textconv", "--ignore-submodules=none", "--diff-filter=AMT",
    "-z", "--name-only", mergeBase, headSha, "--", "*_test.go"];
  const { data, error } = await readGit(git, args, { maxBytes: MAX_LIST_BYTES, maxRecords: maxFiles });
  if (error) return { error };
  const paths = [];
  for (let start = 0; start < data.length;) {
    const end = data.indexOf(0, start);
    if (end <= start) return FAILED;
    paths.push(data.subarray(start, end));
    start = end + 1;
  }
  return { paths };
}

async function readBlob(git, headSha, path) {
  // -z takes a NUL-delimited request on stdin, preserving path bytes even across newlines and invalid UTF-8.
  const input = Buffer.concat([Buffer.from(`${headSha}:`), path, Buffer.from([0])]);
  const { data: header } = await readGit(git, ["cat-file", "-z", "--batch-check=%(objectname) %(objecttype) %(objectsize)"],
    { input, maxBytes: 1024 });
  const match = header?.toString("latin1").match(/^([a-f0-9]{40}|[a-f0-9]{64}) blob (\d+)\n$/);
  if (!match || Number(match[2]) > MAX_BLOB_BYTES) return null;
  const { data } = await readGit(git, ["cat-file", "blob", match[1]], { maxBytes: MAX_BLOB_BYTES });
  return data?.length === Number(match[2]) ? data : null;
}

const escapeByte = (byte) => `\\x${byte.toString(16).toUpperCase().padStart(2, "0")}`;

function displayPath(path) {
  // Map each valid UTF-8 sequence to text, and keep invalid bytes distinct from a literal replacement character.
  const sequences = /[\xc2-\xdf][\x80-\xbf]|[\xe0-\xef][\x80-\xbf]{2}|[\xf0-\xf4][\x80-\xbf]{3}|[\x00-\x1f\x7f-\xff]/g;
  return path.toString("latin1").replace(/[\\|`<>&]/g, "\\$&").replace(sequences, (part) => {
    const bytes = Buffer.from(part, "latin1");
    return isUtf8(bytes) && bytes[0] >= 0x80 ? bytes.toString("utf8") : Array.from(bytes, escapeByte).join("");
  });
}

function rowFor(path, blob) {
  if (blob === null) return { ids: "—", path: displayPath(path), reason: REASON };
  const ids = new Set();
  for (const [id] of blob.toString("latin1").matchAll(/AC-\d+-\d+/g)) ids.add(id);
  return ids.size ? { ids: [...ids].join(", "), path: displayPath(path), reason: REASON } : null;
}

const write = (text) => new Promise((resolve) => process.stdout.write(text, resolve));

/** Adds a separate Go table when there is something to report, without affecting the JS report or status. */
export async function reportGoTests({ mergeBase, headSha, ...options }, { maxFiles = MAX_FILES, commandMs = COMMAND_MS } = {}) {
  const git = { ...options, commandMs, deadline: performance.now() + TOTAL_MS };
  let started = false;
  const print = async ({ ids, reason, path }) => {
    if (!started) {
      started = true;
      await write("\nGo AC discovery\n\n| AC | On main | Test file |\n| --- | --- | --- |\n");
    }
    await write(`| ${ids} | ${cannotRun(reason)} | ${path} |\n`);
  };
  const { paths, error } = await listPaths(git, mergeBase, headSha, maxFiles).catch(() => FAILED);
  if (error) {
    await print({ ids: "—", reason: error, path: "—" });
    return;
  }
  for (const path of paths) {
    const blob = await readBlob(git, headSha, path).catch(() => null);
    const row = rowFor(path, blob);
    if (row) await print(row);
  }
}
