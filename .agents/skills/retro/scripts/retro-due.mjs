#!/usr/bin/env node
// Is a retro due? (#930) Reads only the checkout's origin/main through git, and the sweep's saved lists: no network
// and no model. Fail-closed: anything it can't read or trust exits 2 with one line, never a quiet answer.
//   node retro-due.mjs [due]     due --since <time> (exit 0) when the newest retro on origin/main is over 24 hours old,
//                                5 or more pull requests merged since, or there is none; else not due (...) (exit 1)
//   node retro-due.mjs sweep --prs <prs.json> --ledger <ledger.json>
//                                the same, but not due while a trusted retro pull request is open, a retro runs in
//                                the ledger, today's retro is on main, or nothing merged since the last one
//                                It also logs the window in the clone's private record (retro-window.mjs, #3632): due,
//                                skipped with its reason, a retro in flight as started, an open retro pull request as
//                                finished, and a landing on origin/main. Its line and exit code stay the same either way.
//   node retro-due.mjs age       Last retro: <date> (<n> days ago), or Last retro: none yet
//   node retro-due.mjs since     the time of the last retro, or of the first commit when there is none
// Every mode takes --dir <repo> (default: here) and --now <ISO time> (for tests).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { checkoutTrust, trustedAuthor } from "../../ask/scripts/github-records.mjs";
import { gitTrackingTip, readList } from "./retro-sources.mjs";
import { landings, projectOf, readEvents, recordEvents, stamp } from "./retro-window.mjs";

const DAY = 24 * 3600e3;
const MERGES = 5;
// A retro's file name: a real date, then a plain slug. Any other name in docs/retros/ is not a retro.
const NAME = /^(\d{4}-\d{2}-\d{2})-([a-z0-9][a-z0-9._-]*)\.md$/i;
// A squash merge ends with its pull request number; a merge commit starts with GitHub's own words.
const PR_MERGE = /\(#\d+\)\s*$|^Merge pull request #\d+/;
const MODES = ["due", "sweep", "age", "since"];

/** Thrown for anything that must exit 2. Its message is one line the script wrote, never file text. */
class Refusal extends Error {}

function git(dir, args) {
  try {
    return execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    throw new Refusal(`can't read git (git ${args[0]} failed): run it in a clone with origin fetched`);
  }
}

const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** The commits a shallow clone cut off below: their times and adds stand for history git doesn't have. */
function shallowCut(dir) {
  if (git(dir, ["rev-parse", "--is-shallow-repository"]).trim() !== "true") return new Set();
  const file = git(dir, ["rev-parse", "--path-format=absolute", "--git-path", "shallow"]).trim();
  try {
    return new Set(readFileSync(file, "utf8").split("\n").filter(Boolean));
  } catch {
    throw new Refusal("can't read the shallow clone's boundary: run git fetch --unshallow origin");
  }
}

/** The landing commit's sha and time; a commit at the shallow cut, or after now, is refused. */
function landed(line, cut, now, what) {
  const [sha, at] = line.split("\t");
  const ms = Date.parse(at);
  if (!sha || !Number.isFinite(ms)) throw new Refusal(`can't read when ${what} landed on origin/main`);
  if (cut.has(sha)) throw new Refusal(`this shallow clone doesn't reach ${what}: run git fetch --unshallow origin`);
  if (ms > now) throw new Refusal(`${what} landed after now (${iso(ms)}): check the clock`);
  return { sha, ms };
}

/** The retro names on the tip, as [date, name]. A dated name that is no real day, or a day after today, is refused. */
function retroNames(dir, tip, now) {
  const folder = git(dir, ["ls-tree", "--full-tree", tip, "--", "docs/retros"]);
  if (!folder) return [];
  if (!/^040000 tree /.test(folder)) throw new Refusal("docs/retros on origin/main is not a folder");
  const names = [];
  for (const entry of git(dir, ["ls-tree", "-z", "--full-tree", tip, "--", "docs/retros/"]).split("\0").filter(Boolean)) {
    const [meta, path] = entry.split("\t");
    const name = path.slice("docs/retros/".length);
    const match = NAME.exec(name);
    if (!/^100(644|755) blob /.test(meta) || !match || name.includes("..")) continue;
    const day = Date.parse(`${match[1]}T00:00:00Z`);
    if (!Number.isFinite(day) || iso(day).slice(0, 10) !== match[1]) throw new Refusal(`a retro on origin/main is dated ${match[1]}, which is no real day`);
    if (match[1] > iso(now).slice(0, 10)) throw new Refusal(`a retro on origin/main is dated ${match[1]}, after today: check the clock or the name`);
    names.push([match[1], name]);
  }
  return names;
}

/** The last retro on origin/main: { date, ms, merges }, or null with the first commit's time as `since`. */
export function lastRetro(dir, now) {
  git(dir, ["rev-parse", "--git-dir"]);
  const tip = gitTrackingTip(dir);
  if (!tip) throw new Refusal("no origin/main in this clone: run git fetch origin");
  const cut = shallowCut(dir);
  const names = retroNames(dir, tip, now);
  if (!names.length) {
    const roots = git(dir, ["log", "--max-parents=0", "--format=%H%x09%cI", tip, "--"]).split("\n").filter(Boolean);
    const first = roots.map((line) => landed(line, cut, now, "the first commit")).sort((a, b) => a.ms - b.ms)[0];
    if (!first) throw new Refusal("can't read the first commit on origin/main");
    return { retro: null, since: first.ms };
  }
  const newest = names.reduce((max, [date]) => (date > max ? date : max), "");
  const adds = names.filter(([date]) => date === newest).map(([, name]) => landed(
    git(dir, ["log", "--first-parent", "--diff-filter=A", "-1", "--format=%H%x09%cI", tip, "--", `docs/retros/${name}`]).trim(),
    cut, now, "the last retro"));
  const last = adds.sort((a, b) => b.ms - a.ms)[0];
  const merges = git(dir, ["log", "--first-parent", "--format=%s", `${last.sha}..${tip}`, "--"]).split("\n").filter((s) => PR_MERGE.test(s)).length;
  return { retro: { date: newest, ms: last.ms, merges }, since: last.ms };
}

/** The due check (AC-930-1 to -3): [line, exit code]. */
export function due({ retro, since }, now) {
  if (!retro || now - retro.ms > DAY || retro.merges >= MERGES) return [`due --since ${iso(since)}`, 0];
  return [`not due (last retro ${retro.date}, ${retro.merges} merges since)`, 1];
}

function readLedger(file) {
  const rows = readList(file);
  if (rows.some((row) => row.status === "damaged")) throw new Refusal("the ledger has a damaged line: fix it before a retro starts");
  return rows;
}

// A retro's own window, from the sweep brief's words: `retro --since <time>` (ledger) or `Retro: run since <time>` (title).
const SINCE = /^(?:retro --since|Retro: [a-z0-9-]+ since) (\d{4}-\d{2}-\d{2}T[\d:.]+Z)(?!\S)/;

/**
 * The sweep's guard: one retro at a time, at most one a day, and none for a window with no merges. Returns
 * [line, exit code, events]: the window events the sweep saw, for the private record (#3632).
 */
export function sweepGuard(found, now, { dir, prs, ledger }) {
  const [line, code] = due(found, now);
  if (code !== 0) return [line, code, []];
  const trust = checkoutTrust(dir);
  const retroPrs = readList(prs).filter((pr) => (String(pr.headRefName ?? pr.head?.ref ?? "").startsWith("retro/") ||
    String(pr.title ?? "").startsWith("Retro:")) && trustedAuthor(pr, trust));
  const open = retroPrs[0];
  const runs = readLedger(ledger).filter((row) => /^retro\b/.test(String(row.job ?? "")));
  const { retro } = found;
  const base = { project: projectOf(dir), window: iso(found.since), at: iso(now) };
  const seen = [
    ...runs.map((row) => ({ ...base, window: SINCE.exec(String(row.job))?.[1], phase: "started", at: stamp(row.launched) || base.at })),
    ...retroPrs.map((pr) => ({ ...base, window: SINCE.exec(String(pr.title ?? ""))?.[1], phase: "finished", branch: pr.headRefName ?? pr.head?.ref })),
  ].filter((e) => e.window);
  const skip = (text, reason) => [text, 1, [...seen, { ...base, phase: "skipped", reason }]];
  if (retro?.date === iso(now).slice(0, 10)) return skip("not due (today's retro is on main)", "today's retro is on main");
  if (open) return skip(`not due (retro pull request #${Number.isSafeInteger(open.number) ? open.number : "?"} is open)`, "retro pull request open");
  if (runs.length) return skip("not due (a retro is in flight in the ledger)", "retro in flight");
  if (retro && retro.merges === 0) return skip("not due (no merges since the last retro)", "no merges since");
  return [line, code, [...seen, { ...base, phase: "due" }]];
}

/** Logs the sweep's events and any landing; a write that fails warns on stderr and leaves the sweep's answer as it was. */
function logWindow(dir, events) {
  try {
    recordEvents(dir, events);
    const found = landings(dir, readEvents(dir).events);
    if (found.length) recordEvents(dir, found);
  } catch (err) {
    console.error(`retro-due: window not logged (${String(err.message).split("\n")[0]})`);
  }
}

function parse(argv) {
  const opts = { mode: MODES.includes(argv[0]) ? argv.shift() : "due", dir: process.cwd(), now: Date.now() };
  while (argv.length) {
    const [flag, value] = [argv.shift(), argv.shift()];
    if (value === undefined || !["--dir", "--now", "--prs", "--ledger"].includes(flag)) throw new Refusal(`usage: retro-due.mjs [${MODES.join("|")}] [--dir <repo>] [--now <ISO time>] [--prs <file> --ledger <file>]`);
    opts[flag.slice(2)] = value;
  }
  if (typeof opts.now === "string") {
    if (!/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(opts.now) || !Number.isFinite(Date.parse(opts.now))) throw new Refusal("--now takes an ISO time, such as 2026-12-10T12:00:00Z");
    opts.now = Date.parse(opts.now);
  }
  if ((opts.mode === "sweep") !== Boolean(opts.prs && opts.ledger)) throw new Refusal("sweep takes --prs and --ledger, the sweep's saved lists; no other mode does");
  return opts;
}

function main() {
  const opts = parse(process.argv.slice(2));
  const found = lastRetro(opts.dir, opts.now);
  if (opts.mode === "age") {
    const { retro } = found;
    return [retro ? `Last retro: ${retro.date} (${Math.floor((opts.now - retro.ms) / DAY)} days ago)` : "Last retro: none yet", 0];
  }
  if (opts.mode === "since") return [iso(found.since), 0];
  if (opts.mode !== "sweep") return due(found, opts.now);
  const [line, code, events] = sweepGuard(found, opts.now, opts);
  logWindow(opts.dir, events);
  return [line, code];
}

try {
  const [line, code] = main();
  console.log(line);
  process.exitCode = code;
} catch (err) {
  // A list readList() refused names only its own path and the line of the mistake, never the content.
  console.error(`retro-due: ${err instanceof Refusal ? err.message : String(err.message).split("\n")[0]}`);
  process.exitCode = 2;
}
