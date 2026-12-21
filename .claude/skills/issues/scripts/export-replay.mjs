#!/usr/bin/env node
// Export one frozen issue as a private replay task (#3658): the same requirements and starting state for every builder
// an evaluation compares. Read-only for the project: it writes one file, replay-task.json, to a folder outside any git
// checkout, and only when docs/profile.toml at the base allows it ([evals] replay; unset allows this explicit export,
// false or anything invalid refuses). Merge checks are unchanged: nothing here is read by the gate.
// Usage: node export-replay.mjs --issue-file <issue.json> --base <full commit id> --out <private folder>
//          [--slice <k>] [--clarification <comment id>]... [--repo <checkout>]
//   issue.json is the frozen issue as GitHub's API gave it, with "comments" and edit metadata (trust.mjs's offline form).
// Exit 0: written (or already there, byte for byte). 1: refused, one line naming the field. 2: usage or read error.
// Diagnostics never quote the issue: a refusal names a field and a fixed reason.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { commandFor } from "../../ask/scripts/command-for.mjs";
import { checkoutTrust } from "../../ask/scripts/github-records.mjs";
import { Refusal, buildManifest } from "./replay-manifest.mjs";

export const TASK_FILE = "replay-task.json";
const USAGE = "usage: export-replay.mjs --issue-file <issue.json> --base <full commit id> --out <private folder> [--slice <k>] [--clarification <id>]... [--repo <checkout>]";

/** git in `cwd`, stdout as text; throws on a non-zero exit. */
const gitIn = (cwd) => (args) => {
  const how = commandFor("git", args, { cwd });
  if (how.why) throw new Error("git unavailable");
  return execFileSync(how.file, how.args, { cwd, env: how.env, windowsVerbatimArguments: how.verbatim, encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
};

/** The real path `dir` will have: its nearest existing ancestor resolved, then the rest as written. */
function realTarget(dir) {
  let head = resolve(dir);
  const tail = [];
  while (!existsSync(head)) {
    tail.unshift(basename(head));
    head = dirname(head);
  }
  return join(realpathSync.native(head), ...tail);
}

const inside = (child, parent) => {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/** Refuses a destination in the checkout, or in any git work tree, where a commit could publish the task. */
export function checkDestination(out, checkout) {
  if (!out) throw new Refusal("out", "give a private folder outside the checkout with --out");
  const target = realTarget(out);
  if (inside(target, realTarget(checkout))) throw new Refusal("out", "the folder is inside the checkout; give a private folder outside it");
  let head = target;
  while (!existsSync(head)) head = dirname(head);
  let tracked = true;
  try {
    gitIn(head)(["rev-parse", "--show-toplevel"]);
  } catch {
    tracked = false;
  }
  if (tracked) throw new Refusal("out", "the folder is inside a git work tree; give a private folder outside any checkout");
  return target;
}

/** Write the task once: a second export of the same task finds the same bytes; different bytes are refused. */
function writeTask(target, text) {
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const file = join(target, TASK_FILE);
  if (existsSync(file)) {
    if (readFileSync(file, "utf8") === text) return file;
    throw new Refusal("out", `a different ${TASK_FILE} is already there; choose an empty folder`);
  }
  writeFileSync(file, text, { mode: 0o600, flag: "wx" });
  chmodSync(file, 0o600);
  return file;
}

function parseArgs(argv) {
  const opts = { clarifications: [] };
  for (let i = 0; i < argv.length; i += 2) {
    const [name, value] = [argv[i], argv[i + 1]];
    if (value === undefined) return null;
    if (name === "--issue-file") opts.issueFile = value;
    else if (name === "--base") opts.base = value;
    else if (name === "--out") opts.out = value;
    else if (name === "--repo") opts.repo = value;
    else if (name === "--slice" && /^[1-9]\d{0,3}$/.test(value)) opts.slice = Number(value);
    else if (name === "--clarification" && /^[1-9]\d{0,18}$/.test(value)) opts.clarifications.push(Number(value));
    else return null;
  }
  return opts.issueFile && opts.base && opts.out ? opts : null;
}

export function main(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  const opts = parseArgs(argv);
  if (!opts) return stderr.write(`${USAGE}\n`), 2;
  const checkout = resolve(opts.repo ?? process.cwd());
  let record;
  try {
    record = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(opts.issueFile)));
  } catch (error) {
    // The parser's message can quote the issue; the code alone can't.
    stderr.write(`export-replay: could not read the issue file (${error.code ?? error.name}). Nothing was written.\n`);
    return 2;
  }
  try {
    const target = checkDestination(opts.out, checkout);
    const git = gitIn(checkout);
    const trust = checkoutTrust(checkout);
    const manifest = buildManifest({ record, trust, base: opts.base, git, slice: opts.slice, clarifications: opts.clarifications });
    const file = writeTask(target, `${JSON.stringify(manifest, null, 2)}\n`);
    stdout.write(`export-replay: wrote ${file} (${manifest.digest}, replay ${manifest.replay})\n`);
    return 0;
  } catch (error) {
    if (error instanceof Refusal) return stderr.write(`export-replay: refused, ${error.message}. Nothing was written.\n`), 1;
    stderr.write(`export-replay: could not export (${error.code ?? error.name}). Nothing was written.\n`);
    return 2;
  }
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
