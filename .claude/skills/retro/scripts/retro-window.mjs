#!/usr/bin/env node
// Retro windows from scheduling to landing (#3632): which windows were due, skipped, started, finished and landed on
// the default branch, with their evidence coverage. No network and no model. Decision 3632-3.
//   node retro-window.mjs start --since <ISO time> [--branch <name>] [--dir <repo>] [--now <ISO time>]
//   node retro-window.mjs finish --since <ISO time> --file docs/retros/<name>.md [--coverage <gather.json>] [--dir] [--now]
//   node retro-window.mjs show [--dir <repo>]      checks landings on origin/main first, then prints every window
// The sweep (`retro-due.mjs sweep`) records due, skipped, in-flight starts and open retro pull requests by itself.
// A window is the project (origin owner/repo) and the time it starts: the last retro's landing, as `retro-due.mjs since`
// prints it. The record is append only, one event per window, phase and skip reason, in the clone's git folder (never
// committed or pushed), so a deleted branch keeps it. It stands in for #2360's private writer until that lands.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gitTrackingTip, originSlug } from "./retro-sources.mjs";

export const PHASES = ["due", "skipped", "started", "finished", "landed"];
// Why a due window started nothing: a fixed set, so no free text reaches the record.
export const REASONS = ["today's retro is on main", "retro pull request open", "retro in flight", "no merges since"];
export const COVERAGE = ["full", "partial", "incomplete"];
export const SOURCES = ["prs", "issues"];
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const PROJECT = /^(?:[a-z0-9-]+\/[a-z0-9._-]+|local)$/;
const BRANCH = /^[\w./-]{1,100}$/;
const RETRO_FILE = /^docs\/retros\/\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9._-]*\.md$/i;
const SHA = /^[0-9a-f]{40}$/;
const USAGE = "usage: retro-window.mjs start --since <ISO time> [--branch <name>] | finish --since <ISO time> --file <docs/retros/name.md> [--coverage <gather.json>] | show; each takes [--dir <repo>] [--now <ISO time>]";

/** An ISO time in the record's one form (second precision, Z), or "" when it is no time. */
export const stamp = (v) => {
  const ms = typeof v === "number" ? v : typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v) ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z") : "";
};

const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);

/** One event from untrusted input, with only its known fields in a fixed order, or null. */
export function cleanEvent(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const e = { project: String(raw.project ?? "").toLowerCase(), window: stamp(raw.window), phase: raw.phase, at: stamp(raw.at) };
  if (!PROJECT.test(e.project) || !TIME.test(e.window) || !PHASES.includes(e.phase) || !TIME.test(e.at)) return null;
  if (e.phase === "skipped") {
    if (!REASONS.includes(raw.reason)) return null;
    e.reason = raw.reason;
  }
  if (["started", "finished"].includes(e.phase) && raw.branch !== undefined) {
    if (!BRANCH.test(String(raw.branch)) || String(raw.branch).includes("..")) return null;
    e.branch = String(raw.branch);
  }
  if (["finished", "landed"].includes(e.phase) && raw.file !== undefined) {
    if (!RETRO_FILE.test(String(raw.file)) || String(raw.file).includes("..")) return null;
    e.file = String(raw.file);
  }
  if (e.phase === "landed") {
    if (!SHA.test(String(raw.sha ?? ""))) return null; // a landing names the default-branch commit that holds the retro
    e.sha = raw.sha;
  }
  if (e.phase === "finished" && raw.coverage !== undefined) {
    const [eligible, inspected] = [count(raw.eligible), count(raw.inspected)];
    const incomplete = [raw.incomplete ?? []].flat();
    if (!COVERAGE.includes(raw.coverage) || eligible === null || inspected === null || inspected > eligible
      || !incomplete.every((s) => SOURCES.includes(s))) return null;
    // Full means every eligible change inspected from whole lists: a claim that says otherwise is no event.
    if (raw.coverage === "full" && (inspected < eligible || incomplete.length)) return null;
    if (incomplete.length && raw.coverage !== "incomplete") return null;
    Object.assign(e, { eligible, inspected, coverage: raw.coverage, incomplete: [...new Set(incomplete)].sort() });
  }
  return e;
}

/** The identity a replay must not repeat: one event per project, window, phase and skip reason. */
const eventKey = (e) => [e.project, e.window, e.phase, e.reason ?? ""].join("|");

/** The clone's private window record, inside its git folder, or null outside a git checkout. */
export function windowFile(dir) {
  const out = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const gitDir = out.status === 0 ? out.stdout.trim() : "";
  return gitDir ? join(isAbsolute(gitDir) ? gitDir : resolve(dir, gitDir), "onrails", "retro-windows.jsonl") : null;
}

/** Every valid event in the record, the first of each identity, in the order appended. `skipped` counts bad lines. */
export function readEvents(dir) {
  const file = windowFile(dir);
  const out = { events: [], skipped: 0 };
  if (!file || !existsSync(file) || !lstatSync(file).isFile()) return out; // a link or a pipe is never opened
  const seen = new Set();
  for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    let e;
    try { e = cleanEvent(JSON.parse(line)); } catch { e = null; }
    if (!e) { out.skipped += 1; continue; }
    if (!seen.has(eventKey(e))) { seen.add(eventKey(e)); out.events.push(e); }
  }
  return out;
}

/** Appends new events; a replayed identity is not added again, so the first time of each phase is kept. */
export function recordEvents(dir, raws) {
  const file = windowFile(dir);
  if (!file) throw new Error("not a git checkout: retro windows are kept only in the clone's git folder");
  const have = new Set(readEvents(dir).events.map(eventKey));
  const counts = { added: 0, repeated: 0, skipped: 0 };
  const lines = [];
  for (const raw of raws) {
    const e = cleanEvent(raw);
    if (!e) { counts.skipped += 1; continue; }
    if (have.has(eventKey(e))) { counts.repeated += 1; continue; }
    have.add(eventKey(e));
    lines.push(JSON.stringify(e));
    counts.added += 1;
  }
  if (lines.length) {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${lines.join("\n")}\n`);
  }
  return counts;
}

export const projectOf = (dir) => originSlug(dir) ?? "local";

/** The retro files added on the default branch's first-parent line, oldest first: { sha, ms, file }. Never local work. */
function landedRetros(dir) {
  const tip = gitTrackingTip(dir);
  if (!tip) return [];
  const out = execFileSync("git", ["log", "--first-parent", "--reverse", "--diff-filter=A", "--name-only", "--format=%x00%H%x09%cI", tip, "--", "docs/retros/"],
    { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return out.split("\0").filter(Boolean).flatMap((block) => {
    const [head, ...files] = block.split("\n").filter(Boolean);
    const [sha, at] = head.split("\t");
    return files.filter((f) => RETRO_FILE.test(f)).map((file) => ({ sha, ms: Date.parse(at), file }));
  });
}

/**
 * Landing events for started windows that have none: the first retro added on origin/main after the window began (the
 * finished file, when one was recorded). A retro finished only on a branch or local main is not landed.
 */
export function landings(dir, events) {
  const retros = landedRetros(dir);
  const landed = new Set(events.filter((e) => e.phase === "landed").map((e) => `${e.project}|${e.window}`));
  const out = [];
  for (const s of events.filter((e) => e.phase === "started" && !landed.has(`${e.project}|${e.window}`))) {
    const done = events.find((e) => e.phase === "finished" && e.project === s.project && e.window === s.window);
    const hit = retros.find((r) => r.ms > Date.parse(s.window) && (!done?.file || r.file === done.file));
    if (hit) out.push({ project: s.project, window: s.window, phase: "landed", at: stamp(hit.ms), file: hit.file, sha: hit.sha });
  }
  return out;
}

/** Every window with its phases, newest first. */
export function windows(events) {
  const by = new Map();
  for (const e of events) {
    const k = `${e.project}|${e.window}`;
    if (!by.has(k)) by.set(k, { project: e.project, window: e.window, skipped: [] });
    const w = by.get(k);
    if (e.phase === "skipped") w.skipped.push(e);
    else w[e.phase] = e;
  }
  return [...by.values()].sort((a, b) => b.window.localeCompare(a.window) || a.project.localeCompare(b.project));
}

const coverageText = (f) => (f?.coverage ? `coverage ${f.coverage}: ${f.inspected} of ${f.eligible} eligible inspected${f.incomplete.length ? `, incomplete source ${f.incomplete.join(", ")}` : ""}` : "coverage not recorded");

/** The window view as lines: each window's phases with their times. IDs, times, files and counts only. */
export function windowLines(dir) {
  const rows = windows(readEvents(dir).events);
  if (!rows.length) return ["no retro windows recorded"];
  return [`retro windows: ${rows.length}`, ...rows.map((w) => {
    const parts = [w.due && `due ${w.due.at}`, ...w.skipped.map((s) => `skipped ${s.at} (${s.reason})`), w.started && `started ${w.started.at}`,
      w.finished && `finished ${w.finished.at}${w.finished.file ? ` ${w.finished.file}` : ""}`,
      w.landed ? `landed ${w.landed.at} ${w.landed.sha.slice(0, 12)}` : w.started && "not landed"].filter(Boolean);
    return `  ${w.project} since ${w.window} · ${parts.join(" · ")} · ${coverageText(w.finished)}`;
  })];
}

/** The coverage of a gatherer's --json output, as finished-event fields. */
export function coverageOf(data) {
  const c = data?.coverage;
  return c ? { eligible: c.eligible, inspected: c.inspected, coverage: c.status, incomplete: c.incomplete } : {};
}

/** A JSON file, or a refusal that names only its path: the engine's own message can quote the content. */
function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error(`can't read ${file} as the gatherer's --json output`);
  }
}

function parse(argv) {
  const cmd = argv.shift();
  const allowed = { start: ["--since", "--branch"], finish: ["--since", "--file", "--coverage"], show: [] }[cmd];
  if (!allowed) return null;
  const opts = { cmd, dir: process.cwd(), now: Date.now() };
  while (argv.length) {
    const [flag, value] = [argv.shift(), argv.shift()];
    if (value === undefined || ![...allowed, "--dir", "--now"].includes(flag)) return null;
    opts[flag.slice(2)] = value;
  }
  if (typeof opts.now === "string") opts.now = Date.parse(opts.now);
  if (!Number.isFinite(opts.now) || (cmd !== "show" && !stamp(opts.since)) || (cmd === "finish" && !opts.file)) return null;
  return opts;
}

/** Runs one command; returns [lines, exit code]. A second start for one window is refused (exit 1), so no duplicate runs. */
export function main(argv) {
  const opts = parse(argv);
  if (!opts) throw new Error(USAGE);
  const base = { project: projectOf(opts.dir), window: stamp(opts.since), at: stamp(opts.now) };
  if (opts.cmd === "show") {
    const found = landings(opts.dir, readEvents(opts.dir).events);
    if (found.length) recordEvents(opts.dir, found);
    return [windowLines(opts.dir), 0];
  }
  if (opts.cmd === "start") {
    const c = recordEvents(opts.dir, [{ ...base, phase: "started", ...(opts.branch && { branch: opts.branch }) }]);
    if (c.skipped) throw new Error("the start is not a valid window event: check --since and --branch");
    return c.added ? [[`started window ${base.project} since ${base.window}`], 0] : [[`already started: window ${base.project} since ${base.window}`], 1];
  }
  const coverage = opts.coverage ? coverageOf(readJson(opts.coverage)) : {};
  const c = recordEvents(opts.dir, [{ ...base, phase: "finished", file: opts.file, ...coverage }]);
  if (c.skipped) throw new Error("the finish is not a valid window event: check --file and --coverage");
  return [[c.added ? `finished window ${base.project} since ${base.window} (not landed until origin/main holds ${opts.file})` : `already finished: window ${base.project} since ${base.window}`], 0];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [lines, code] = main(process.argv.slice(2));
    console.log(lines.join("\n"));
    process.exitCode = code;
  } catch (err) {
    console.error(`retro-window: ${String(err.message).split("\n")[0]}`);
    process.exitCode = 2;
  }
}
