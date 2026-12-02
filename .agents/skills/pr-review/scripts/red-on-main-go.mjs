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

function readGit(git, args, { maxBytes, maxRecords = Infinity, allowDifference = false }) {
  const remaining = Math.min(git.commandMs, git.deadline - performance.now());
  if (remaining <= 0) return Promise.resolve(FAILED);
  return new Promise((resolve) => {
    const child = spawn("git", [...GIT_CONFIG, ...args], {
      cwd: git.top, env: git.env, detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "ignore"],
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
    child.once("close", (code) => {
      clearTimeout(timer);
      git.onChild(null);
      if (error || (code !== 0 && !(allowDifference && code === 1))) resolve(error === CUT ? { error } : FAILED);
      else resolve({ data: Buffer.concat(chunks, bytes), code });
    });
  });
}

const goDiff = (filter, format, mergeBase, headSha) => [
  "diff", "--no-renames", "--no-ext-diff", "--no-textconv", "--ignore-submodules=none", `--diff-filter=${filter}`,
  ...format, mergeBase, headSha, "--", "*_test.go",
];

async function listFiles(git, mergeBase, headSha, maxFiles) {
  // Hold the bounded list until Git closes so a cut list cannot produce partial file results.
  const args = goDiff("AMT", ["-z", "--raw", "--no-abbrev"], mergeBase, headSha);
  // With renames disabled, each raw entry has two NUL fields: metadata and path.
  const { data, error } = await readGit(git, args, { maxBytes: MAX_LIST_BYTES, maxRecords: maxFiles * 2 });
  if (error) return { error };
  const files = [];
  for (let start = 0; start < data.length;) {
    const header = data.indexOf(0, start);
    if (header <= start) return FAILED;
    const match = /^:[0-7]{6} ([0-7]{6}) [a-f0-9]+ ([a-f0-9]{40}|[a-f0-9]{64}) [AMT]$/.exec(data.toString("latin1", start, header));
    const end = data.indexOf(0, header + 1);
    if (!match || end <= header + 1) return FAILED;
    const [, mode, oid] = match;
    const blob = mode.startsWith("100") || mode === "120000" ? oid : null;
    files.push({ path: data.subarray(header + 1, end), blob });
    start = end + 1;
  }
  return { files };
}

async function readBlob(git, oid) {
  if (!oid) return null;
  const { data: header } = await readGit(git, ["cat-file", "-s", oid], { maxBytes: 1024 });
  const match = header?.toString("latin1").match(/^(\d+)\n$/);
  if (!match || Number(match[1]) > MAX_BLOB_BYTES) return null;
  const { data } = await readGit(git, ["cat-file", "blob", oid], { maxBytes: MAX_BLOB_BYTES });
  return data?.length === Number(match[1]) ? data : null;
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
export async function reportGoTests({ mergeBase, headSha, hasGoTests, ...options }, { maxFiles = MAX_FILES, commandMs = COMMAND_MS } = {}) {
  const git = { ...options, commandMs, deadline: performance.now() + TOTAL_MS };
  if (!hasGoTests) {
    // Main's JS diff filters out type changes, so check for Go type changes separately.
    const args = goDiff("T", ["--quiet"], mergeBase, headSha);
    const { code } = await readGit(git, args, { maxBytes: 0, allowDifference: true }).catch(() => FAILED);
    if (code !== 1) return;
  }
  let started = false;
  const print = async ({ ids, reason, path }) => {
    if (!started) {
      started = true;
      await write("\nGo AC discovery\n\n| AC | On main | Test file |\n| --- | --- | --- |\n");
    }
    await write(`| ${ids} | ${cannotRun(reason)} | ${path} |\n`);
  };
  const { files, error } = await listFiles(git, mergeBase, headSha, maxFiles).catch(() => FAILED);
  if (error) {
    await print({ ids: "—", reason: error, path: "—" });
    return;
  }
  for (const { path, blob } of files) {
    const content = await readBlob(git, blob).catch(() => null);
    const row = rowFor(path, content);
    if (row) await print(row);
  }
}
