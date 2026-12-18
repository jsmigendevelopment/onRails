#!/usr/bin/env node
// The private launch record (#2375): what each launched job was asked to run on, and what its runtime said it ran on.
// It lives beside the launch ledger, in <project>.launches.jsonl in the board's folder: never in the checkout, never
// through a link, mode 0600. It stays private because #1935 keeps model names out of commits, pull requests and
// comments, so nothing here prints a model or an effort.
//   node launches.mjs request --launch <id> --generation <n> --job <job> --head <sha> [--issue <n>] [--pr <n>]
//       [--reason "<why>"]     before dispatch: the job's model and effort from roles.mjs --job, as requested
//   node launches.mjs observe --launch <id> --generation <n> --job <job> --head <sha>
//       JSON on stdin: {model, effort, model_source, effort_source, unknown_reason}, each optional. After the run.
//   node launches.mjs status --launch <id>     the newest attempt: requested, match, mismatch or incomplete
// A retry is the next generation. It never changes an earlier attempt, and evidence only counts for the attempt with
// the same launch, generation, job and head. A field the runtime didn't report stays null, with a reason. Never infer
// one from token counts, a model's name, the prompt or a clean exit. Every command takes --project <name>.
// Exit 2: a usage error or a refusal to write. ONRAILS_NOW sets the clock, for tests.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JOBS, readProfiles, resolveJob } from "../../routing/scripts/roles.mjs";
import { append, ledgerFile } from "./ledger.mjs";

const VERSION = 1;
const LAUNCH = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,119}$/;
const SHA = /^[0-9a-f]{7,64}$/;
const EVIDENCE = ["model", "effort", "model_source", "effort_source", "unknown_reason"];
const refuse = (message, code = 2) => Object.assign(new Error(message), { exit: code });

/** Lower-case words and numbers, so "Claude Opus 5.5" and "claude-opus-5-5" read the same. */
const words = (name) => String(name).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const effortOf = (value) => (String(value).toLowerCase() === "xhigh" ? "extra-high" : String(value).toLowerCase());

/** True when the observed model is the requested one or a version of it: "claude-opus" is met by "claude-opus-5-5". */
export function sameModel(requested, observed) {
  const want = words(requested), got = words(observed);
  return want.length > 0 && want.every((word, i) => got[i] === word);
}

/** match, mismatch or incomplete, with the fields that differ and the fields the runtime didn't report. */
export function compare(request, observed) {
  const mismatch = [], unknown = [];
  const same = { model: sameModel, effort: (want, got) => effortOf(want) === effortOf(got) };
  for (const field of ["model", "effort"]) {
    const got = observed[field];
    if (got === null || got === undefined) unknown.push(field);
    else if (!same[field](request[`requested_${field}`], got)) mismatch.push(field);
  }
  return { comparison: mismatch.length ? "mismatch" : unknown.length ? "incomplete" : "match", mismatch, unknown };
}

/** The evidence a runtime gave, checked: known keys only, so no prompt, transcript or account ever lands here. */
function evidence(text) {
  let given;
  try { given = JSON.parse(text || "{}"); } catch { throw refuse("evidence on stdin isn't JSON"); }
  if (given === null || typeof given !== "object" || Array.isArray(given)) throw refuse("evidence must be a JSON object");
  const extra = Object.keys(given).filter((key) => !EVIDENCE.includes(key));
  if (extra.length) throw refuse(`evidence keys ${extra.join(", ")} aren't kept. Keys: ${EVIDENCE.join(", ")}`);
  for (const key of EVIDENCE) {
    const value = given[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string" || !value.trim() || value.length > 200 || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value)) {
      throw refuse(`${key} must be one line of text, at most 200 characters, or null`);
    }
  }
  return given;
}

/** Every entry in the record, in order. A line that can't be read stops the command: nothing is judged on a guess. */
export function readLaunches(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").flatMap((line, i) => {
    if (!line) return [];
    try { return [JSON.parse(line)]; } catch { throw refuse(`line ${i + 1} of ${file} can't be read`); }
  });
}

const attempts = (entries, launch) => entries.filter((e) => e.op === "request" && e.launch_id === launch);

function request(at, opts, entries) {
  const earlier = attempts(entries, opts.launch);
  const next = earlier.reduce((n, e) => Math.max(n, e.generation), 0) + 1;
  if (opts.generation !== next) throw refuse(`launch ${opts.launch} is at generation ${next - 1}; a new attempt is generation ${next}`);
  const route = resolveJob(readProfiles(at.root), opts.job, (line) => console.error(line));
  append(at, {
    v: VERSION, op: "request", launch_id: opts.launch, generation: opts.generation, job: opts.job, role: route.role,
    issue: opts.issue ?? null, pr: opts.pr ?? null, head_sha: opts.head, at: at.now,
    requested_model: route.model, requested_effort: route.effort, route_source: route.from, route_reason: opts.reason ?? null,
  });
  console.log(`requested · ${opts.launch}#${opts.generation} · ${opts.job}`);
  return 0;
}

function observe(at, opts, entries, given) {
  const asked = attempts(entries, opts.launch).find((e) => e.generation === opts.generation);
  if (!asked) throw refuse(`no request for launch ${opts.launch} generation ${opts.generation}`);
  for (const [name, value] of [["job", opts.job], ["head_sha", opts.head]]) {
    if (asked[name] !== value) throw refuse(`this evidence is for another ${name === "job" ? "job" : "revision"} than launch ${opts.launch}#${opts.generation}, so it can't count for it`);
  }
  if (entries.some((e) => e.op === "observe" && e.launch_id === opts.launch && e.generation === opts.generation)) {
    throw refuse(`launch ${opts.launch}#${opts.generation} already has its evidence; a retry is the next generation`);
  }
  const observed = { model: given.model ?? null, effort: given.effort === undefined || given.effort === null ? null : effortOf(given.effort) };
  const result = compare(asked, observed);
  const reason = result.unknown.length ? given.unknown_reason ?? `the runtime reported no ${result.unknown.join(" or ")}` : null;
  append(at, {
    v: VERSION, op: "observe", launch_id: opts.launch, generation: opts.generation, job: opts.job, head_sha: opts.head, at: at.now,
    actual_model: observed.model, actual_effort: observed.effort,
    model_source: observed.model === null ? null : given.model_source ?? null,
    effort_source: observed.effort === null ? null : given.effort_source ?? null,
    unknown_reason: reason, ...result,
  });
  console.log(line(opts.launch, opts.generation, opts.job, result));
  return 0;
}

/** One line for people: it names fields, never a model or an effort. */
function line(launch, generation, job, { comparison, mismatch = [], unknown = [] }) {
  const more = [mismatch.length && `differs: ${mismatch.join(", ")}`, unknown.length && `unknown: ${unknown.join(", ")}`].filter(Boolean);
  return [comparison, `${launch}#${generation}`, job, ...more].join(" · ");
}

function status(entries, launch) {
  const newest = attempts(entries, launch).at(-1);
  if (!newest) throw refuse(`no request for launch ${launch}`);
  const seen = entries.find((e) => e.op === "observe" && e.launch_id === launch && e.generation === newest.generation);
  console.log(line(launch, newest.generation, newest.job, seen ?? { comparison: "requested" }));
  return 0;
}

function parseArgs(argv) {
  const opts = {};
  const [command, ...rest] = argv;
  const names = ["--launch", "--generation", "--job", "--head", "--issue", "--pr", "--reason", "--project"];
  for (let i = 0; i < rest.length; i++) {
    if (!names.includes(rest[i]) || i + 1 >= rest.length) throw refuse(`unknown option or missing value: ${rest[i]}`);
    opts[rest[i].slice(2)] = rest[++i];
  }
  for (const name of ["generation", "issue", "pr"]) {
    if (opts[name] === undefined) continue;
    if (!/^[1-9]\d{0,8}$/.test(opts[name])) throw refuse(`--${name} must be a positive whole number`);
    opts[name] = Number(opts[name]);
  }
  if (!LAUNCH.test(opts.launch ?? "")) throw refuse("--launch needs an ID: letters, digits and . _ : @ -, at most 120");
  if (command !== "status") {
    if (opts.generation === undefined) throw refuse("--generation is needed");
    if (!Object.hasOwn(JOBS, opts.job ?? "")) throw refuse(`--job is one of ${Object.keys(JOBS).join(", ")}`);
    if (!SHA.test(opts.head ?? "")) throw refuse("--head needs the commit the job runs on");
  }
  return { command, opts };
}

function main(argv) {
  if (!["request", "observe", "status"].includes(argv[0])) {
    console.error("Usage: launches.mjs request|observe|status --launch <id> [--generation <n> --job <job> --head <sha>] [--project <name>]");
    return 2;
  }
  const { command, opts } = parseArgs(argv);
  const start = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  let checkout;
  try {
    checkout = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: start, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    checkout = ""; // not in a checkout: there is none to keep the record out of
  }
  const now = new Date(process.env.ONRAILS_NOW || Date.now());
  if (Number.isNaN(now.getTime())) throw refuse("ONRAILS_NOW isn't a time");
  const at = { file: ledgerFile(opts.project, "launches"), checkout, root: checkout || start, now: now.toISOString() };
  const entries = readLaunches(at.file);
  if (command === "status") return status(entries, opts.launch);
  if (command === "request") return request(at, opts, entries);
  return observe(at, opts, entries, evidence(readFileSync(0, "utf8")));
}

/** True when node started this file, also through a symlink: import.meta.url is the real path (#506). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`launches: ${e.message}`);
    process.exitCode = e.exit ?? 2;
  }
}
