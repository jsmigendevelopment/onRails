// `npx onrails insights [dir] | --all <folder> [--since <yyyy-mm-dd>] [--json <file>]` (#339, part of #281): prints where
// onRails wastes time or quality, from the records in docs/insights/ of one repo, or of every onRails repo under a
// folder. It only reads: the one file it writes is the --json file you name, and never a record. `insights --week`
// is the weekly report (insights-week.mjs). The numbers are in insights-numbers.mjs; the records' format, and the
// check that a file is one, in insights-record.mjs. Exit 2: a bad argument, or a folder or file it cannot read or write.
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { numbers } from "./insights-numbers.mjs";
import { timeText, validate } from "./insights-record.mjs";

const USAGE = "usage: onrails insights [dir | --all <folder>] [--since <yyyy-mm-dd>] [--json <file>]\n       onrails insights --week [<yyyy-Www>] [dir]";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A record is a few hundred bytes (the writer's cap is 16 KB). A bigger file is no record: it is skipped, not read. */
const MAX_FILE = 64 * 1024;
const MAX_DEPTH = 3;
const SKIP_DIRS = new Set(["node_modules"]);

/** Reads the arguments: { dir, all, json, since }, or a string that says what is wrong. */
function parse(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (["--all", "--json", "--since"].includes(a)) {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--") || opts[a.slice(2)] !== undefined) return `${a} needs one value`;
      opts[a.slice(2)] = value;
    } else if (a.startsWith("-") || opts.dir !== undefined) return `unknown argument ${a}`;
    else opts.dir = a;
  }
  if (opts.all !== undefined && opts.dir !== undefined) return "a folder and --all are two ways to say where; use one";
  if (opts.since !== undefined) {
    const at = Date.parse(`${opts.since}T00:00:00Z`);
    if (!DAY.test(opts.since) || Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== opts.since) return `--since ${opts.since} isn't a date (yyyy-mm-dd)`;
  }
  return opts;
}

const isDir = (path) => {
  try { return lstatSync(path).isDirectory(); } catch { return false; } // a missing path, or a link, is no folder
};
const isLink = (path) => {
  try { return lstatSync(path).isSymbolicLink(); } catch { return false; }
};
const exists = (path) => {
  try { return lstatSync(path) !== undefined; } catch { return false; }
};

/** The onRails repos under a folder, at most 3 levels down: a git repo with docs/insights/ or .onrails.json. Never follows a link or goes into a repo. */
export function findRepos(folder, depth = 1) {
  const found = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isDirectory() || SKIP_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
    const path = join(folder, entry.name);
    if (exists(join(path, ".git"))) {
      if (isDir(join(path, "docs", "insights")) || exists(join(path, ".onrails.json"))) found.push(path);
    } else if (depth < MAX_DEPTH) found.push(...findRepos(path, depth + 1));
  }
  return found.sort();
}

/** Every valid record of one repo, oldest first, and how many files were no record. `since` leaves out older day folders. */
export function readRepo(root, since) {
  const base = join(root, "docs", "insights");
  const records = [];
  let skipped = 0;
  // Every part under the repo must be a real folder: a linked docs folder would read records from outside the repo.
  if (!isDir(join(root, "docs")) || !isDir(base)) return { records, skipped };
  for (const day of readdirSync(base, { withFileTypes: true })) {
    if (day.isDirectory() && DAY.test(day.name) && (since === undefined || day.name >= since)) {
      for (const name of readdirSync(join(base, day.name)).filter((n) => n.endsWith(".json"))) {
        const record = readRecord(join(base, day.name, name));
        if (record) records.push(record);
        else skipped += 1;
      }
    } else if (!day.isDirectory() && DAY.test(day.name)) skipped += 1; // a stray file named like a day folder
  }
  return { records: records.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)), skipped };
}

/** The record in a file, or null when the file is no record (not a plain file, too big, not JSON, or invalid). */
function readRecord(path) {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > MAX_FILE) return null;
    const record = JSON.parse(readFileSync(path, "utf8"));
    return validate(record).length === 0 ? record : null;
  } catch {
    return null; // not JSON: skipped
  }
}

/** The repo this folder is in, or null: with no folder named, a folder that is in no repo is not guessed at. */
function repoRoot() {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

const row = (cells) => `|${cells.map((c) => ` ${c} `).join("|")}|`;
const table = (head, rows) => [row(head), row(head.map(() => "---")), ...rows.map(row)];
const unknown = (value, f = (x) => x) => (value === null ? "unknown" : f(value));
const count = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

function reviewSection(rows) {
  if (!rows.length) return ["## Review rejections per skill, model and effort", "", "No review records."];
  return ["## Review rejections per skill, model and effort", "",
    ...table(["Skill", "Model", "Effort", "Rejected"], rows.map((r) => [r.skill, r.model, r.effort, `${r.rejections} of ${r.reviews}`])), "",
    "A rejection is a review record whose verdict is changes. A carried review (the same verdict on a merge commit) is not counted again."];
}

function checkSection(c) {
  return ["## Wasted check runs and flaky tests", "",
    `Check runs: ${c.runs}. Wasted: ${c.wasted} (failed or run again). Flaky: ${c.flaky} (passed on a rerun).`];
}

function mergedSection(rows, fix) {
  if (!rows.length) return ["## Fix rounds, time and usage per merged pull request", "", "No merge records."];
  const body = rows.map((r) => [`${r.repo} #${r.pr}`, unknown(r.minutes, timeText), r.fixRounds, r.usageRecords, r.minutesWaited]);
  return ["## Fix rounds, time and usage per merged pull request", "",
    `Fix rounds to merge: ${fix.fixRounds} over ${count(fix.mergedPullRequests, "merged pull request")}.`, "",
    ...table(["Pull request", "First job to merge", "Fix rounds", "Usage records", "Minutes waited"], body), "",
    "Time runs from the pull request's first job record (its issue's records from before it was opened count) to its merge record."];
}

/** The report as Markdown. */
function report(repos, n, since, root) {
  const skipped = repos.reduce((sum, r) => sum + r.skipped, 0);
  const skip = skipped ? ` ${count(skipped, "file")} skipped: not a valid record.` : "";
  const from = since ? ` From ${since} (UTC).` : "";
  return [`# onRails insights · ${root}`, "", `${count(repos.length, "repo")}, ${count(n.records, "record")}.${from}${skip}`, "",
    ...table(["Repo", "Records", "Skipped"], repos.map((r) => [r.name, r.records.length, r.skipped])), "",
    ...reviewSection(n.reviewRejections), "", ...mergedSection(n.mergedPullRequests, n.fixRoundsToMerge), "", ...checkSection(n.checkRuns), ""].join("\n");
}

/** True for a path inside a docs/insights/ folder: a record's folder is the writers' alone. */
const inRecords = (path) => path.split(sep).some((part, i, parts) => part === "insights" && parts[i - 1] === "docs");

/** Where a write to this path would land: links followed, also a dangling one, and the folders that don't exist yet. */
function landing(path, hops = 0) {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    if (parent === path) return path;
    const real = landing(parent, hops);
    try {
      return hops < 40 ? landing(resolve(real, readlinkSync(path)), hops + 1) : join(real, basename(path));
    } catch {
      return join(real, basename(path)); // not a link: the file isn't there yet
    }
  }
}

/** True when a write to `path` would land in a docs/insights/ folder, by its name, or by where links lead (a linked folder or record file). */
function intoRecords(path, repos) {
  const real = landing(path);
  if (inRecords(path) || inRecords(real)) return true;
  return repos.some((r) => {
    try {
      const base = realpathSync(join(r.path, "docs", "insights"));
      return real === base || real.startsWith(base + sep);
    } catch {
      return false; // the repo has no records folder
    }
  });
}

/** Writes the dataset. */
function writeJson(path, repos, n) {
  const data = { repos: repos.map((r) => ({ name: r.name, path: r.path, records: r.records.length, skipped: r.skipped })), records: repos.flatMap((r) => r.records), numbers: n };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
}

const isFolder = (path) => {
  try { return statSync(path).isDirectory(); } catch { return false; }
};
const fail = (message) => (process.stderr.write(`insights: ${message}\n`), 2);
/** The one-line reason a file system call failed. */
const why = (err) => `${err.path ?? "a path"}: ${err.code ?? err.message}`;

/** Finds the repos and reads their records. A folder that can't be read throws, for main to say in one line. */
function load(opts, where) {
  const paths = opts.all !== undefined ? findRepos(where) : [where];
  return paths.map((path) => ({ name: basename(path), path, ...readRepo(path, opts.since) }));
}

/** Prints the summary the arguments ask for; returns the exit code. */
export function main(argv) {
  const opts = parse(argv);
  if (typeof opts === "string") return process.stderr.write(`insights: ${opts}\n${USAGE}\n`), 2;
  const json = opts.json === undefined ? undefined : resolve(opts.json);
  if (json !== undefined && inRecords(json)) return fail("--json never writes inside docs/insights/; name another file.");
  if (json !== undefined && isFolder(json)) return fail(`--json ${json} is a folder; name a file`);
  const root = opts.all === undefined && opts.dir === undefined ? repoRoot() : null;
  if (opts.all === undefined && opts.dir === undefined && root === null) {
    return process.stderr.write(`insights: this folder is in no repo; name a folder, or use --all\n${USAGE}\n`), 2;
  }
  const where = resolve(opts.all ?? opts.dir ?? root);
  if (isLink(where)) return fail(`${where} is a link, not a folder; name the folder it points to`);
  if (!isDir(where)) return fail(`${where} isn't a folder`);
  let repos;
  try {
    repos = load(opts, where);
  } catch (err) {
    return fail(`can't read ${why(err)}`);
  }
  if (json !== undefined && intoRecords(json, repos)) return fail("--json never writes inside docs/insights/; name another file.");
  const n = numbers(repos);
  try {
    if (json !== undefined) writeJson(json, repos, n);
  } catch (err) {
    return fail(`can't write ${why(err)}`);
  }
  process.stdout.write(report(repos, n, opts.since, where));
  return 0;
}
