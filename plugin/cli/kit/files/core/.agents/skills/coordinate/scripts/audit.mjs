#!/usr/bin/env node
// When the full-suite audit of main is due (#2264), and the last audit's result. The state is one line in
// docs/state.md, kept the way timer.mjs keeps the Sweep timer line:
//   Last audit: <sha> · <running|pass|fail> · started <ISO time, UTC> · green <sha|none>
// Both limits count from when the last audit started: 10 merges (commits on main's first-parent line) or 2 hours.
// No dependencies. Exit 0 means due or done, 1 means not due, 2 means a usage or read error (nothing changes).
//   node audit.mjs due --sha <main sha>                          prints due or not due, and why
//   node audit.mjs record --sha <sha> --state running|pass|fail  writes the line; a pass sets the green sha
//   node audit.mjs issue --sha <sha> --test <file> [--name <test name>] --error <file>
//                                                                prints a p1 bug issue for one failing test (#2265)
// --file <path> (default docs/state.md), --repo <dir> (default .) and --started <ISO> (record only) work too.
// The clock is ONRAILS_NOW (an ISO time) in tests, else the real time.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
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

// `issue` (#2265). Test output and commit subjects are untrusted and go into a public issue. Fail-closed: each sits in a
// fence or a code span nothing in it can close, hidden characters show escaped, and a body that can't fit isn't printed.
const ERROR_LINES = 200;
const ERROR_CHARS = 20000;
const LOG_LINES = 100;
const LOG_CHARS = 10000;
const NAME_CHARS = 500;
const TITLE_CHARS = 60; // a title stays under GitHub's 256, even with the longest code span delimiters
const BODY_MAX = 60000; // under GitHub's 65,536, with room for what #2266 adds when it files the issue
const ERROR_BYTES = 16 * 1024 * 1024;
const LABELS = "bug, priority:p1";
// Control, format, line and paragraph separator, and invisible characters: everything missing-records.mjs's HIDDEN has.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
const longest = (text, run) => (text.match(run) ?? []).reduce((most, r) => Math.max(most, r.length), 0);

/** Text cut to maxLines lines and maxChars shown characters, hidden characters escaped. A newline stays one only when maxLines > 1. */
export function clip(text, maxLines, maxChars) {
  let shown = "", lines = 1, used = 0;
  for (const c of text) {
    const newline = c === "\n" && maxLines > 1;
    const s = !newline && HIDDEN.test(c) ? `\\u{${c.codePointAt(0).toString(16)}}` : c;
    if ((newline && lines === maxLines) || shown.length + s.length > maxChars) break;
    if (newline) lines++;
    shown += s;
    used += c.length;
  }
  const total = text.split("\n").length;
  return { shown, cut: used < text.length, lines, total, leftLines: total - lines, leftChars: text.length - used };
}

/** A fenced block that nothing in the text can close: its fence is longer than any backtick or tilde run in it. */
const fenced = (text) => {
  const fence = "`".repeat(Math.max(3, longest(text, /`+|~+/g) + 1));
  return `${fence}\n${text}\n${fence}`;
};

/** One line of text in a code span that nothing in it can close early, cut to max shown characters. */
function span(text, max) {
  const c = clip(text, 1, max);
  const tick = "`".repeat(longest(c.shown, /`+/g) + 1);
  return `${tick} ${c.shown} ${tick}${c.cut ? " (cut)" : ""}`;
}

function issueBody({ sha, test, name, error, green, log }, limit) {
  const e = clip(error, ERROR_LINES, limit);
  const l = clip(log, LOG_LINES, LOG_CHARS);
  const range = green ? `${green}..${sha}` : `-n 20 ${sha}`;
  const note = (c, what) => (c.cut ? ["", `The ${what} is cut: it shows ${c.lines} of ${c.total} lines, and leaves out ${c.leftLines} lines and ${c.leftChars} characters.`] : []);
  const text = [
    "A full-suite audit of main found a failing test.",
    "",
    `- Main: ${span(sha, 40)}`,
    `- Test file: ${span(test, NAME_CHARS)}`,
    `- Test: ${name === undefined ? "not named: the file failed as a whole" : span(name, NAME_CHARS)}`,
    "",
    "## Error",
    "",
    fenced(e.shown),
    ...note(e, "error"),
    "",
    "## The test file's commits",
    "",
    green ? `Since the last green audit, ${span(green, 40)}:` : "No audit of main has passed yet, so there's no green sha. The file's last 20 commits:",
    "",
    span(`git log --oneline ${range} -- ${test}`, NAME_CHARS + 100),
    "",
    l.shown ? fenced(l.shown) : "No commit in that range changed the file.",
    ...note(l, "list"),
  ].join("\n");
  return { text, shown: e.shown.length };
}

/** The issue for one failing test: { title, labels, body }, or null when no body fits under BODY_MAX. */
export function issue(input) {
  let limit = ERROR_CHARS;
  for (let tries = 0; tries < 5 && limit > 0; tries++) {
    const body = issueBody(input, limit);
    if (body.text.length <= BODY_MAX) return { title: `Audit: ${span(input.name ?? input.test, TITLE_CHARS)} fails on main`, labels: LABELS, body: body.text };
    // A shorter error also shortens its fence, so the body shrinks by at least the overflow.
    limit = Math.min(limit, body.shown) - (body.text.length - BODY_MAX);
  }
  return null;
}

// As saved-pass.mjs runs git: no hooks, no fsmonitor, no global or system config, no signature check (it could start
// gpg), and literal pathspecs, so a test path is only ever a path. Its env is only PATH, as lane-evidence.mjs's: no
// token and no GIT_ variable that moves the repository or adds config.
const SAFE_GIT = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.attributesFile=/dev/null", "-c", "log.showSignature=false", "--literal-pathspecs"];
function git(repo, args) {
  const env = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ATTR_NOSYSTEM: "1", HOME: "/dev/null", XDG_CONFIG_HOME: "/dev/null",
    GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1", GIT_CEILING_DIRECTORIES: dirname(realpathSync(repo)),
  };
  const r = spawnSync("git", [...SAFE_GIT, ...args], { cwd: repo, env, encoding: "utf8", maxBuffer: ERROR_BYTES, stdio: ["ignore", "pipe", "pipe"] });
  if (r.error || r.status !== 0) throw new Error(`git ${args[0]} failed: ${r.error?.message ?? (r.stderr.trim() || `exit ${r.status}`)}`);
  return r.stdout;
}

// Relative, inside the tree, one path: no leading slash or drive, no "..", no empty or "." part, no NUL.
const badTestPath = (p) => !p || p.length > 4096 || /^[\\/]|^[A-Za-z]:|\0/.test(p) || p.includes("..") || p.split(/[\\/]/).some((s) => s === "" || s === ".");

/** True when path is a regular file (not a link, folder or submodule) in the tree of commit sha. */
function inTree(repo, sha, path) {
  const entries = git(repo, ["ls-tree", "-z", "--full-tree", `${sha}^{commit}`, "--", path]).split("\0").filter(Boolean);
  const m = entries.length === 1 && /^(\d{6}) (\w+) [0-9a-f]+\t([^]*)$/.exec(entries[0]);
  return Boolean(m) && m[3] === path && m[2] === "blob" && (m[1] === "100644" || m[1] === "100755");
}

function readError(path) {
  const file = statSync(path);
  if (!file.isFile() || file.size > ERROR_BYTES) throw new Error(`--error must be a file of at most 16 MB: ${path}`);
  return readFileSync(path, "utf8").replace(/\r\n/g, "\n").replace(/\n$/, "");
}

/** Prints the issue for `issue`, or exits 2 with a reason and prints nothing. */
function printIssue(opts, text) {
  const last = parse(text);
  if (last === "bad") return console.error("The Last audit line can't be read, so the last green audit isn't known."), 2;
  const green = last && last.green !== "none" ? last.green : null;
  try {
    if (!inTree(opts.repo, opts.sha, opts.test)) return console.error(`--test isn't a file in the tree of ${opts.sha}: ${opts.test}`), 2;
    const error = readError(opts.error);
    const log = git(opts.repo, ["log", "--oneline", "--no-decorate", "--no-color", "--no-show-signature", ...(green ? [`${green}..${opts.sha}`] : ["-n", "20", opts.sha]), "--", opts.test]);
    const out = issue({ sha: opts.sha, test: opts.test, name: opts.name, error, green, log: log.replace(/\n$/, "") });
    if (!out) return console.error(`The issue body can't fit under ${BODY_MAX} characters, so none is printed.`), 2;
    process.stdout.write(`${out.title}\n${out.labels}\n\n${out.body}\n`);
    return 0;
  } catch (e) {
    return console.error(e.message), 2;
  }
}

const STATE_FLAGS = ["sha", "state", "file", "repo", "started"];
const FLAGS = { due: STATE_FLAGS, record: STATE_FLAGS, issue: ["sha", "test", "name", "error", "file", "repo"] };

function readArgs(argv) {
  const [cmd, ...rest] = argv;
  const opts = { file: "docs/state.md", repo: "." };
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i]?.replace(/^--/, "");
    if (!rest[i]?.startsWith("--") || !(Object.hasOwn(FLAGS, cmd) ? FLAGS[cmd] : STATE_FLAGS).includes(name) || rest[i + 1] === undefined) return { cmd, error: `can't read the arguments at "${rest[i]}"` };
    opts[name] = rest[i + 1];
  }
  return { cmd, opts };
}

function main(argv) {
  const usage = "Usage: audit.mjs due --sha <sha> | record --sha <sha> --state running|pass|fail | issue --sha <sha> --test <file> [--name <name>] --error <file>  [--file <path>] [--repo <dir>] [--started <ISO>]";
  const { cmd, opts, error } = readArgs(argv);
  const clock = process.env.ONRAILS_NOW ? Date.parse(process.env.ONRAILS_NOW) : Date.now();
  const started = opts?.started === undefined ? undefined : Date.parse(opts.started);
  const bad =
    error ||
    (!Object.hasOwn(FLAGS, cmd) && "the command must be due, record or issue") ||
    (!SHA.test(opts.sha ?? "") && "--sha needs a commit sha of 7 to 40 hex digits") ||
    (cmd === "record" && !STATES.has(opts.state) && "--state must be running, pass or fail") ||
    (cmd === "due" && opts.state !== undefined && "due takes no --state") ||
    (cmd === "issue" && badTestPath(opts.test) && "--test must be a relative path in the repo, with no \"..\"") ||
    (cmd === "issue" && !opts.error && "--error needs the file that holds the test's error") ||
    (cmd === "issue" && opts.name === "" && "--name can't be empty") ||
    (!Number.isFinite(clock) && "ONRAILS_NOW must be an ISO time") ||
    (opts.started !== undefined && (cmd !== "record" || !Number.isFinite(started)) && "--started is an ISO time, for record only");
  if (bad) return console.error(`${bad}\n${usage}`), 2;
  const path = resolve(opts.file);
  const text = existsSync(path) ? readFileSync(path, "utf8") : "# State\n";
  if (cmd === "issue") return printIssue(opts, text);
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
