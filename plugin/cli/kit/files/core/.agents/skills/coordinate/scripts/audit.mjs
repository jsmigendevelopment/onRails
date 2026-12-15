#!/usr/bin/env node
// When the full-suite audit of main is due (#2264), and the last audit's result. The state is one line in
// docs/state.md, kept the way timer.mjs keeps the Sweep timer line:
//   Last audit: <sha> · <running|pass|fail> · started <ISO time, UTC> · green <sha|none>
// Both limits count from when the last audit started: 10 merges (commits on main's first-parent line) or 2 hours.
// No dependencies. Exit 0 means due or done, 1 means not due, 2 means a usage or read error (nothing changes).
//   node audit.mjs due --sha <main sha>                          prints due or not due, and why
//   node audit.mjs record --sha <sha> --state running|pass|fail  writes the line; a pass sets the green sha
// --file <path> (default docs/state.md), --repo <dir> (default .) and --started <ISO> (record only) work too.
// The clock is ONRAILS_NOW (an ISO time) in tests, else the real time.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MINUTE = 6e4;
const MERGES = 10;
const EVERY = 120 * MINUTE;
const STUCK = 240 * MINUTE;
const SHA = /^[0-9a-f]{7,40}$/i;
const STATES = new Set(["running", "pass", "fail"]);
// [ \t], not \s: the match must not eat the blank line above it.
const LINE = /^[ \t]*[-*]?[ \t]*(?:\*\*)?Last audit:(?:\*\*)?[^\n]*$/m;
const FIELDS = /Last audit:(?:\*\*)?\s*(\S+) · (running|pass|fail) · started (\S+) · green (\S+)\s*$/;

/** The last audit in a state file's text: null (no line), "bad" (a line that can't be read) or { sha, state, started, green }. */
export function parse(text) {
  const line = text.match(LINE)?.[0];
  if (line === undefined || /Last audit:(?:\*\*)?\s*none\s*$/.test(line)) return null;
  const m = FIELDS.exec(line);
  const started = m && Date.parse(m[3]);
  if (!m || !SHA.test(m[1]) || !Number.isFinite(started) || !(m[4] === "none" || SHA.test(m[4]))) return "bad";
  return { sha: m[1], state: m[2], started: m[3], startedMs: started, green: m[4] };
}

/** The line for an audit. */
export const format = (a) => `Last audit: ${a.sha} · ${a.state} · started ${a.started} · green ${a.green}`;

/** The text with its Last audit line replaced, or added after the first heading, never at the end. */
export function withLine(text, audit) {
  const line = format(audit);
  if (LINE.test(text)) return text.replace(LINE, line);
  const heading = /^#[^\n]*$/m.exec(text);
  if (!heading) return `${line}\n\n${text}`;
  const end = heading.index + heading[0].length;
  const rest = text.slice(end).replace(/^\n+/, "");
  return `${text.slice(0, end)}\n\n${line}\n${rest ? `\n${rest}` : ""}`;
}

const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** Merges on main's first-parent line after the audited sha, or null when git can't count them. */
function countMerges(repo, audited, sha) {
  try {
    const out = execFileSync("git", ["rev-list", "--count", "--first-parent", `${audited}..${sha}`], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return Number(out.trim());
  } catch {
    return null;
  }
}

/** Decides `due`. Returns { code, out }: 0 due, 1 not due, 2 an input that can't be read. */
export function due(text, sha, now, merges) {
  const last = parse(text);
  if (last === "bad") return { code: 2, out: "The Last audit line can't be read. Expected: Last audit: <sha> · <running|pass|fail> · started <ISO time> · green <sha|none>" };
  if (!last) return { code: 0, out: "due: no audit has run yet" };
  const age = now - last.startedMs;
  if (last.state === "running") {
    if (age >= STUCK) return { code: 0, out: `due: the last audit started ${last.started} and is still running after 4 hours; it looks stuck` };
    return { code: 1, out: `not due: an audit is running, started ${last.started}` };
  }
  if (last.sha.toLowerCase() === sha.toLowerCase()) return { code: 1, out: `not due: main is still ${last.sha}, the last audited sha` };
  const count = merges(last.sha);
  if (count === null) return { code: 2, out: `can't count merges from ${last.sha} to ${sha}: is it in this repo's history?` };
  if (count >= MERGES) return { code: 0, out: `due: ${count} merges since the last audit started` };
  if (age >= EVERY) return { code: 0, out: `due: ${Math.floor(age / MINUTE)} minutes since the last audit started and main has moved` };
  return { code: 1, out: `not due: ${count} of ${MERGES} merges, ${Math.ceil((EVERY - age) / MINUTE)} minutes left` };
}

/** Records an audit. A pass sets the green sha; running and fail keep the earlier one. A new start time comes from now. */
export function record(text, sha, state, now, started) {
  const last = parse(text);
  if (last === "bad") return { code: 2, out: "The Last audit line can't be read, so it is left alone." };
  const same = last && last.sha.toLowerCase() === sha.toLowerCase() && last.state === "running";
  const audit = {
    sha,
    state,
    started: started ?? (same ? last.started : iso(now)),
    green: state === "pass" ? sha : (last?.green ?? "none"),
  };
  return { code: 0, out: format(audit), text: withLine(text, audit) };
}

function readArgs(argv) {
  const [cmd, ...rest] = argv;
  const opts = { file: "docs/state.md", repo: "." };
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i]?.replace(/^--/, "");
    if (!rest[i]?.startsWith("--") || !["sha", "state", "file", "repo", "started"].includes(name) || rest[i + 1] === undefined) return { cmd, error: `can't read the arguments at "${rest[i]}"` };
    opts[name] = rest[i + 1];
  }
  return { cmd, opts };
}

function main(argv) {
  const usage = "Usage: audit.mjs due --sha <sha> | record --sha <sha> --state running|pass|fail  [--file <path>] [--repo <dir>] [--started <ISO>]";
  const { cmd, opts, error } = readArgs(argv);
  const clock = process.env.ONRAILS_NOW ? Date.parse(process.env.ONRAILS_NOW) : Date.now();
  const started = opts?.started === undefined ? undefined : Date.parse(opts.started);
  const bad =
    error ||
    (!["due", "record"].includes(cmd) && "the command must be due or record") ||
    (!SHA.test(opts.sha ?? "") && "--sha needs a commit sha of 7 to 40 hex digits") ||
    (cmd === "record" && !STATES.has(opts.state) && "--state must be running, pass or fail") ||
    (cmd === "due" && opts.state !== undefined && "due takes no --state") ||
    (!Number.isFinite(clock) && "ONRAILS_NOW must be an ISO time") ||
    (opts.started !== undefined && (cmd !== "record" || !Number.isFinite(started)) && "--started is an ISO time, for record only");
  if (bad) return console.error(`${bad}\n${usage}`), 2;
  const path = resolve(opts.file);
  const text = existsSync(path) ? readFileSync(path, "utf8") : "# State\n";
  const r = cmd === "due" ? due(text, opts.sha, clock, (audited) => countMerges(opts.repo, audited, opts.sha)) : record(text, opts.sha, opts.state, clock, started === undefined ? undefined : iso(started));
  if (r.text !== undefined && r.text !== text) writeFileSync(path, r.text);
  (r.code === 2 ? console.error : console.log)(r.out);
  return r.code;
}

/** True when node started this file, also through a symlinked file or folder (#506, as in timer.mjs). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
