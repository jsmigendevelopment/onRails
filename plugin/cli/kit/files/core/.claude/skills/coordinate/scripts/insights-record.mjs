// The insights record format (#329, part of #281): one small JSON file per event in docs/insights/<yyyy-mm-dd>/.
// This is the master copy. scripts/sync-skills.mjs copies it to the coordinate skill (next to insights.mjs, the writer)
// and to cli/src, because skill scripts can't import each other. Plain Node 22, no dependencies.
// Format and kinds: .agents/skills/coordinate/references/insights.md.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

export const VERSION = 1;
export const TEXT_CAP = 200;
/** At this many counted lines or more, a pull request fails the size check (pr-size.mjs's MAX_CHANGED_LINES, #427). */
export const SIZE_LIMIT = 1000;
/** The title of the records-only pull request `insights.mjs land` opens (#748): flow.mjs counts merges by it. */
export const RECORDS_TITLE = "Insights records (no issue)";
const SHA = /^[0-9a-f]{40}$/;
// A rule's path holds no space, colon or control character (#334): records name it as people read it.
const RULE = /^(?:[^\s:\u0000-\u001f\u007f]+:\d+|hook:[\w-]+|missing)$/;
/** An ask record's file name (#334): what an answer record's answered names. */
export const ASK_FILE = /^\d{4}-ask-\d+-[0-9a-f]{6}\.json$/;

// A field spec: type (int, num, str, bool, list, json), required, and for str an optional list of values or a pattern.
const int = (req = true) => ({ type: "int", req });
const num = (req = true) => ({ type: "num", req });
const str = (req = true, values) => ({ type: "str", req, values });
const bool = (req = true) => ({ type: "bool", req });
// A list holds text items, except check's commands, whose objects checkCommands checks.
const list = (req = true, items = "text") => ({ type: "list", req, items });

export const OUTCOMES = ["started", "pr-opened", "finished", "handed-off", "stopped", "failed", "swept", "paused", "ended", "pass", "fail"];

export const ENVELOPE = {
  issue: { type: "int", req: false, nullable: true },
  pr: { type: "int", req: false, nullable: true },
  sha: { type: "str", req: false, nullable: true, pattern: SHA, hint: "40 lowercase hex characters" },
  job: { type: "str", req: false, nullable: true },
  tool: { type: "str", req: false, nullable: true },
  model: str(false),
  effort: str(false),
  // Where model and effort were read, or why one is unknown (#129).
  model_from: str(false),
  source: str(false, ["board"]),
};

/**
 * Fields only older records hold (#380, #431): a plan's meter at a run's start and end. onRails no longer reads or writes
 * them (decision 1098-1). validate() still accepts them, so records already on main stay valid; writeProblems refuses them.
 */
export const RETIRED = ["usage_before", "usage_after", "usage_from", "usage_window_before", "usage_window_after", "usage_resets_before", "usage_resets_after"];

/** Why a run's work went back (#380): too big, a must-fix finding, a red check, the machine, or a process rule. */
const SEND_BACKS = ["size", "review-must", "checks", "infra", "process"];
/** The outcomes a send-back may come with: a run that passed or finished sent nothing back. */
const SENT_BACK = ["fail", "failed", "stopped", "handed-off"];

export const KINDS = {
  // lines is a size-check record's counted lines of the head it checked (#427). The RETIRED fields are read-only text.
  job: {
    outcome: str(true, OUTCOMES), started: str(false), ended: str(false), send_back: str(false, SEND_BACKS), lines: int(false),
    ...Object.fromEntries(RETIRED.map((name) => [name, str(false)])),
  },
  // state, fence and a null failed_step come from the local gate's mark-check.mjs --record (#331, decision 331-1).
  check: {
    commands: list(true, "object"), failed_step: { type: "str", req: false, nullable: true }, flaky_rerun: bool(false),
    state: str(false, ["success", "failure"]), fence: str(false),
  },
  review: { round: int(), verdict: str(true, ["pass", "changes"]), must: int(), nice: int(), categories: list(false),
    findings: list(false, "object"), review_jobs: list(false),
  },
  "review-return": { supersedes: list(), review_jobs: list(false) },
  "fix-round": { round: int(), fixed: int() },
  ask: {
    rule: { type: "str", req: true, pattern: RULE, hint: "<path>:<line>, hook:<event> or missing" },
    level: str(true, ["blocker", "decision", "fyi"]), waited_minutes: num(false), full_should_prevent: bool(false),
    rule_ok: bool(false), title: str(false),
    answered: { type: "str", req: false, pattern: ASK_FILE, hint: "an ask record's file name, <hhmm>-ask-<n>-<id>.json" },
  },
  touch: { what: str(true, ["sign-in", "merge", "yes", "paste", "answer", "other"]), minutes: num() },
  merge: { conflicted: list() },
  rollback: { why: str(), place: str(true, ["test", "production"]) },
  block: { check: str(), rung: str() },
  // Read-only (decision 1098-1): an old wait at a plan's limit. validate() accepts it; writeProblems refuses a new one.
  usage: { limit: str(), waited_minutes: num() },
  gate: { pass: str(), issues_done: int(), hours_to_ready: num() },
  note: {
    kind_of: str(true, ["went-right", "went-wrong", "look-again"]), belongs: str(true, ["project", "kit", "tool"]),
    text: str(), links: list(false),
  },
};

/** The spec of one field of a kind, or undefined. */
export function fieldSpec(kind, name) {
  // Only text names a kind or field: Object.hasOwn would turn ["review"] into "review" (#332).
  if (typeof name !== "string") return undefined;
  if (Object.hasOwn(ENVELOPE, name)) return ENVELOPE[name];
  return typeof kind === "string" && Object.hasOwn(KINDS, kind) && Object.hasOwn(KINDS[kind], name) ? KINDS[kind][name] : undefined;
}

/** Turns a key=value string from the command line into the field's type. Throws a message that names the field. */
export function coerce(kind, name, raw) {
  const spec = fieldSpec(kind, name);
  if (!spec) throw new Error(`${name}: not a field of ${kind}`);
  if (spec.nullable && raw === "null") return null;
  if (spec.type === "int" || spec.type === "num") {
    const n = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(n)) throw new Error(`${name}: "${raw}" isn't a number`);
    return n;
  }
  if (spec.type === "bool") {
    if (raw !== "true" && raw !== "false") throw new Error(`${name}: must be true or false`);
    return raw === "true";
  }
  if (spec.type === "list") {
    if (raw.trim().startsWith("[")) {
      try { return JSON.parse(raw); } catch { throw new Error(`${name}: isn't a JSON list`); }
    }
    return raw === "" ? [] : raw.split(",");
  }
  return raw;
}

/** A num value: fractions stay (a check's 95.5 seconds), but never past the safe integer range (#411). */
const safeNumber = (value) => typeof value === "number" && value >= 0 && value <= Number.MAX_SAFE_INTEGER;

function checkField(name, spec, value) {
  if (value === undefined) return spec.req ? `${name}: required` : null;
  if (value === null) return spec.nullable ? null : `${name}: can't be null`;
  if (spec.type === "int" && !(Number.isSafeInteger(value) && value >= 0)) return `${name}: must be a whole number up to ${Number.MAX_SAFE_INTEGER}`;
  if (spec.type === "num" && !safeNumber(value)) return `${name}: must be a number from 0 to ${Number.MAX_SAFE_INTEGER}`;
  if (spec.type === "bool" && typeof value !== "boolean") return `${name}: must be true or false`;
  if (spec.type === "list" && !Array.isArray(value)) return `${name}: must be a list`;
  if (spec.type === "str") {
    if (typeof value !== "string" || value === "") return `${name}: must be text`;
    if (value.length > TEXT_CAP) return `${name}: longer than ${TEXT_CAP} characters`;
    if (spec.values && !spec.values.includes(value)) return `${name}: must be one of ${spec.values.join(", ")}`;
    if (spec.pattern && !spec.pattern.test(value)) return `${name}: must be ${spec.hint}`;
  }
  if (spec.type === "list" && spec.items === "text" && value.some((v) => typeof v !== "string")) return `${name}: each item must be text`;
  if (spec.type === "list" && value.some((v) => typeof v === "string" && v.length > TEXT_CAP)) {
    return `${name}: an item is longer than ${TEXT_CAP} characters`;
  }
  return null;
}

/** The only keys a commands item has: any other, an own __proto__ included, is refused (#411). */
const COMMAND_KEYS = ["name", "result", "seconds"];

/** The characters the gate's mark-check.mjs refuses in a command name (#386, #465): control (C0, DEL, C1), format (a zero-width space, a bidi override), and line and paragraph separators. */
const NAME_CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

function checkCommands(commands) {
  for (const c of commands) {
    if (!c || typeof c !== "object" || typeof c.name !== "string" || !["pass", "fail", "skipped"].includes(c.result)
      || !safeNumber(c.seconds)) {
      return "commands: each item needs name, result (pass, fail or skipped) and seconds";
    }
    if (Object.keys(c).some((k) => !COMMAND_KEYS.includes(k))) return `commands: an item has a key other than ${COMMAND_KEYS.join(", ")}`;
    if (c.name === "") return "commands: a name is empty";
    if (c.name.length > TEXT_CAP) return `commands: a name is longer than ${TEXT_CAP} characters`;
    if (NAME_CONTROL.test(c.name)) return "commands: a name holds a control, format, line-separator or paragraph-separator character";
  }
  return null;
}

/** Exactly what toISOString writes for it: Date.parse alone reads "(...)" as a comment and takes offsets (#411). */
const isoUtc = (at) => typeof at === "string" && !Number.isNaN(Date.parse(at)) && new Date(at).toISOString() === at;

/** A zone the way toISOString writes it (Z), or as an offset. Without one, Date.parse reads a time in the reader's own zone. */
const ZONE = /(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * A started or ended that reads as a time must say its zone (#572). Not the strict `at` form: the writer's callers pass
 * `date -u +%Y-%m-%dT%H:%M:%SZ`, with no milliseconds. Text that is no time stays valid; the report reads it as unknown.
 */
function zoneProblems(record) {
  return ["started", "ended"]
    .filter((name) => typeof record[name] === "string" && !Number.isNaN(Date.parse(record[name])) && !ZONE.test(record[name]))
    .map((name) => `${name}: a time must say its zone, as toISOString writes it (2026-11-27T14:20:00.000Z or 2026-11-27T14:20:00Z)`);
}

/** The rules of a job record: zoned times (#572) and a send-back only on a run that sent work back (#380). */
function jobProblems(record) {
  const errors = zoneProblems(record);
  if (record.send_back !== undefined && !SENT_BACK.includes(record.outcome)) {
    errors.push(`send_back: only on a run that sent work back (outcome ${SENT_BACK.join(", ")})`);
  }
  return errors;
}

/**
 * The size-check rules of a record with lines (#427): the count belongs to one head, of a size check that passed or
 * failed, and a failed one is the size send-back, which pr-size.mjs gives only at the limit or over it.
 */
function sizeProblems(record) {
  const errors = [];
  if (record.job !== "size-check") errors.push("lines: only on a size-check job record");
  else if (!["pass", "fail"].includes(record.outcome)) errors.push("lines: only with outcome pass or fail");
  if (typeof record.sha !== "string") errors.push("sha: required with lines (the head that was counted)");
  if (record.outcome === "fail" && record.job === "size-check") {
    if (Number.isSafeInteger(record.lines) && record.lines < SIZE_LIMIT) errors.push(`lines: a failed size check counted ${SIZE_LIMIT} or more, not ${record.lines}`);
    if (record.send_back !== "size") errors.push("send_back: a failed size check with lines is send_back=size");
  }
  return errors;
}

/** An ask's title is shown to people, and an answer always says how long it waited (#334). */
function askProblems(record) {
  const errors = [];
  if (typeof record.title === "string" && CONTROL.test(record.title)) errors.push("title: holds a control character (U+0000 to U+001F or U+007F)");
  if (record.answered !== undefined && record.waited_minutes === undefined) errors.push("waited_minutes: required with answered");
  return errors;
}

/** The fields the run line prints (#129). A control character there, a newline above all, could fake a second run line. */
const PRINTED = ["job", "model", "effort", "model_from"];
const CONTROL = /[\u0000-\u001f\u007f]/;
/** Next line, line separator, paragraph separator: not in CONTROL, but some viewers break a line at them (#513). Text fields keep them. */
const LINE_BREAK = /[\u0085\u2028\u2029]/;

const BLOCKER_CATEGORIES = ["regression", "claim-bypass", "ac-without-real-test", "weakened-test", "broken-check"];
const MANDATORY_STOPS = [
  "critical-finding", "failed-required-guard", "unreadable-hidden-code", "invalid-suspicious-code-allow-review",
  "sandbox-violation", "always-stop-item",
];
const FINDING_LOCATION = /^(?:AC-[1-9]\d*-[1-9]\d*|.+:[1-9]\d*)$/;
const FOLLOW_UP = /^(?:#[1-9]\d*|https:\/\/[^/\s]+\/[^/\s]+\/[^/\s]+\/issues\/[1-9]\d*)$/;

function findingProblem(finding) {
  if (!finding || typeof finding !== "object" || Array.isArray(finding)) return "must be an object";
  if (finding.severity === "nice to have") {
    if (finding.stop !== undefined) return "a mandatory stop must be marked must fix";
    return typeof finding.follow_up === "string" && FOLLOW_UP.test(finding.follow_up)
      ? null : "follow_up must link an issue by number (#123) or URL";
  }
  if (finding.severity !== "must fix") return 'severity must be "must fix" or "nice to have"';
  if (finding.stop !== undefined) {
    if (!MANDATORY_STOPS.includes(finding.stop)) return `stop must be one of ${MANDATORY_STOPS.join(", ")}`;
  } else if (!BLOCKER_CATEGORIES.includes(finding.category)) {
    return `category must be one of ${BLOCKER_CATEGORIES.join(", ")}`;
  }
  if (typeof finding.location !== "string" || !FINDING_LOCATION.test(finding.location)) {
    return "location must name a file and line or the missing AC ID";
  }
  for (const field of ["expected", "actual", "evidence"]) {
    if (typeof finding[field] !== "string" || !finding[field].trim()) return `${field} is required`;
  }
  return null;
}

function reviewProblems(record) {
  const errors = [];
  let must = 0;
  let nice = 0;
  for (const [index, finding] of record.findings.entries()) {
    const numbered = Number.isSafeInteger(finding?.number) && finding.number > 0;
    if (finding?.number !== undefined && !numbered) {
      errors.push(`finding ${index + 1}: number must be a positive whole number`);
    }
    const problem = findingProblem(finding);
    if (problem) errors.push(`finding ${numbered ? finding.number : index + 1}: ${problem}`);
    if (finding?.severity === "must fix") must++;
    if (finding?.severity === "nice to have") nice++;
  }
  if (record.must !== must || record.nice !== nice) errors.push("findings: counts must match must and nice");
  if (record.verdict !== (must ? "changes" : "pass")) errors.push("verdict: request changes exactly when there is a must-fix finding");
  return errors;
}

function reviewReturnProblems(record) {
  const errors = [];
  if (!Number.isSafeInteger(record.pr) || record.pr < 1) errors.push("pr: required for a returned verdict");
  if (typeof record.sha !== "string") errors.push("sha: required for a returned verdict");
  if (record.source !== undefined) errors.push("source: the coordinator records verdict returns");
  if (!Array.isArray(record.supersedes) || !record.supersedes.length
    || record.supersedes.some((id) => typeof id !== "string" || !/^[0-9a-f]{64}$/.test(id))) {
    errors.push("supersedes: requires the SHA-256 IDs of the returned review records");
  }
  return errors;
}

/** Only the code review records on a returned verdict can be superseded. */
export const codeReviewRecord = (r) => r.source !== "board" && (
  (r.kind === "job" && r.job === "review-code") || (r.kind === "review" && (r.job == null || r.job === "review-code"))
);

/** Identifies the writer's verdict before harvest adds its job associations. */
export function reviewRecordId(record) {
  const { review_jobs, ...original } = record;
  return createHash("sha256").update(JSON.stringify(record.kind === "review" ? original : record)).digest("hex");
}

function returnReceiptPath(root, record) {
  // A pull request can supply record bytes but cannot write the coordinator's Git metadata.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(PATH|HOME|USERPROFILE|SYSTEMROOT)$/i.test(name)));
  const git = spawnSync("git", ["rev-parse", "--absolute-git-dir"], {
    cwd: root, env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
  });
  const dir = git.stdout?.trim();
  return git.status === 0 && isAbsolute(dir) ? join(dir, "onrails", "review-returns", reviewRecordId(record)) : null;
}

/** The coordinator's local receipt for these exact bytes: 0 for a return, the PR number after land, or null. */
export function reviewReturnReceipt(root, record) {
  const path = returnReceiptPath(root, record);
  if (!path) return null;
  try {
    const value = readFileSync(path, "utf8");
    return /^\d+\n$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/** Attest a return, then bind it to the records PR that land published from this checkout. */
export function rememberReviewReturn(root, record, pr = 0) {
  const path = returnReceiptPath(root, record);
  if (!path) throw new Error("couldn't find the coordinator's Git directory for the review return");
  mkdirSync(dirname(path), { recursive: true });
  try {
    writeFileSync(path, `${pr}\n`, { flag: pr ? "w" : "wx" });
  } catch (error) {
    if (pr || error.code !== "EEXIST") throw error;
  }
}

/** Returns the record objects superseded by a coordinator return on their own PR and head. */
export function supersededReviews(records) {
  const returns = records.filter((r) => r.kind === "review-return");
  if (!returns.length) return new Set();
  const key = (r, id) => `${r.pr}:${r.sha}:${id}`;
  const ids = new Set(returns.flatMap((r) => r.supersedes.map((id) => key(r, id))));
  const reviews = records.filter((r) => r.kind === "review" && codeReviewRecord(r));
  const superseded = new Set(reviews.filter((r) => ids.has(key(r, reviewRecordId(r)))));
  const jobKeys = (r) => (r.review_jobs ?? []).map((id) => key(r, id));
  const returnedJobs = new Set(returns.flatMap(jobKeys));
  const activeJobs = new Set(reviews.filter((r) => !superseded.has(r)).flatMap(jobKeys));
  for (const r of records) {
    if (r.kind !== "job" || !codeReviewRecord(r)) continue;
    const id = key(r, reviewRecordId(r));
    if (returnedJobs.has(id) && !activeJobs.has(id)) superseded.add(r);
  }
  return superseded;
}

/** The problems with a record, each starting with the field's name. An empty list means it is valid. */
export function validate(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return ["record: must be an object"];
  const errors = [];
  if (record.v !== VERSION) errors.push(`v: must be ${VERSION}`);
  // Own text keys only: "constructor" is no kind, and neither is ["review"], which Object.hasOwn reads as "review" (#332).
  const kinds = typeof record.kind === "string" && Object.hasOwn(KINDS, record.kind) ? KINDS[record.kind] : undefined;
  if (!kinds) return [...errors, `kind: must be one of ${Object.keys(KINDS).join(", ")}`];
  if (!isoUtc(record.at)) errors.push("at: must be a UTC ISO time, exactly as toISOString writes it (2026-11-27T14:32:00.000Z)");
  const board = record.source === "board";
  for (const [name, spec] of Object.entries(ENVELOPE)) {
    const e = checkField(name, spec, record[name]);
    if (e) errors.push(e);
  }
  for (const name of ["model", "effort"]) if (record[name] === undefined) errors.push(`${name}: required (unknown when not known)`);
  for (const name of PRINTED) {
    if (typeof record[name] !== "string") continue;
    if (CONTROL.test(record[name])) errors.push(`${name}: holds a control character (U+0000 to U+001F or U+007F)`);
    else if (LINE_BREAK.test(record[name])) errors.push(`${name}: holds a line-break character (U+0085, U+2028 or U+2029)`);
  }
  for (const [name, spec] of Object.entries(kinds)) {
    const e = checkField(name, board ? { ...spec, req: false } : spec, record[name]);
    if (e) errors.push(e);
  }
  for (const name of Object.keys(record)) {
    if (!["v", "kind", "at"].includes(name) && !Object.hasOwn(ENVELOPE, name) && !Object.hasOwn(kinds, name)) errors.push(`${name}: not a field of ${record.kind}`);
  }
  if (record.kind === "check" && Array.isArray(record.commands)) {
    const e = checkCommands(record.commands);
    if (e) errors.push(e);
  }
  if (record.kind === "job") errors.push(...jobProblems(record));
  if (record.kind === "job" && record.lines !== undefined) errors.push(...sizeProblems(record));
  if (record.kind === "ask") errors.push(...askProblems(record));
  if (record.kind === "review" && Array.isArray(record.findings)) errors.push(...reviewProblems(record));
  if (record.kind === "review-return") errors.push(...reviewReturnProblems(record));
  if (Array.isArray(record.review_jobs) && record.review_jobs.some((id) => !/^[0-9a-f]{64}$/.test(id))) {
    errors.push("review_jobs: requires SHA-256 IDs of code review job records");
  }
  if (record.kind === "note" && !board && record.kind_of !== "went-right" && !(Array.isArray(record.links) && record.links.length)) {
    errors.push("links: required unless kind_of is went-right");
  }
  return errors;
}

/** A review job's name starts with this (review-code, review-security): its record is a reviewer's verdict. */
const REVIEW_JOB = /^review-/;

/**
 * The rules only a new record must meet (#749). `insights.mjs line` and `write` add these to validate(), so a bad record
 * is refused as it is printed, not at the merge step, where `carry` finds it. validate() never runs them: records already
 * on main, and harvest, has-records and land --verify, keep the older, wider rule. Board records are the board's own.
 */
export function writeProblems(record) {
  if (!record || typeof record !== "object" || record.source === "board") return [];
  const errors = RETIRED.filter((name) => record[name] !== undefined).map((name) => `${name}: no longer written (decision 1098-1)`);
  if (record.kind === "usage") errors.push("kind: usage is no longer written (decision 1098-1)");
  if (record.kind === "review-return") errors.push("kind: use return-review to record a returned verdict");
  const review = record.kind === "job" && typeof record.job === "string" && REVIEW_JOB.test(record.job);
  if ((record.kind === "review" || record.kind === "check" || review) && typeof record.sha !== "string") {
    errors.push(`sha: required on a ${review ? "review job" : record.kind} record (sha=<the full 40-character sha of the commit you ${record.kind === "check" ? "checked" : "reviewed"}>); the merge step finds the record by it`);
  }
  if (!review) return errors;
  // Local mode has no pull request: its reviewer names the issue, and has-records --issue finds the record by that.
  if (!Number.isSafeInteger(record.pr) && !Number.isSafeInteger(record.issue)) {
    errors.push("pr: required on a review job (pr=<the pull request's number>; with no pull request, issue=<n>); the merge step finds the record by it");
  }
  if (typeof record.outcome === "string" && !["pass", "fail"].includes(record.outcome)) {
    errors.push(`outcome: a review job ends pass or fail (pass for approve, fail for request changes), not ${record.outcome}`);
  }
  return errors;
}

/** <hhmm>-<kind>-<n>-<id>.json: n is the PR, else the issue, else 0; id is 6 random hex characters (decision 329-1). */
export function fileName(record, id = randomBytes(3).toString("hex")) {
  const at = new Date(record.at);
  const hhmm = String(at.getUTCHours()).padStart(2, "0") + String(at.getUTCMinutes()).padStart(2, "0");
  return `${hhmm}-${record.kind}-${record.pr ?? record.issue ?? 0}-${id}.json`;
}

/** The folder a record goes in, relative to the repo root: docs/insights/<UTC yyyy-mm-dd>. */
export function dayFolder(record) {
  return `docs/insights/${new Date(record.at).toISOString().slice(0, 10)}`;
}

/** A run's start or end as a UTC time, to the minute or finer. Anything else gives no duration (#129). */
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?Z$/;
const stamp = (text) => (typeof text === "string" && STAMP.test(text) ? Date.parse(text) : Number.NaN);

/** Whole minutes from a job record's started to its ended, else to its at. Null when either isn't a UTC time, or it runs backwards. */
export function minutes(record) {
  const ms = stamp(record.ended ?? record.at) - stamp(record.started);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 60000) : null;
}

/** Minutes as people read them: "6 min", "1 h 25 min", or unknown for null. */
export function timeText(mins) {
  if (mins === null) return "unknown";
  if (mins < 1) return "under 1 min";
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, "0")} min`;
}

function target(record) {
  const at = record.sha ? ` @ ${record.sha.slice(0, 7)}` : "";
  if (record.pr != null) return `#${record.pr}${at}`;
  return record.issue != null ? `issue #${record.issue}${at}` : record.sha ? record.sha.slice(0, 7) : "no target";
}

/**
 * A job record as one line people read (#129): job · model · effort · time [· outcome] · target, then why, when the
 * model or effort is unknown and the record says. `mins` defaults to minutes(record); a start record has no time yet.
 */
export function runLine(record, { mins = minutes(record), outcome = false } = {}) {
  const parts = [record.job ?? "unknown", record.model, record.effort, record.outcome === "started" ? "-" : timeText(mins)];
  if (outcome) parts.push(record.outcome ?? "unknown");
  parts.push(target(record));
  if ((record.model === "unknown" || record.effort === "unknown") && record.model_from) parts.push(`unknown: ${record.model_from}`);
  return parts.join(" · ");
}

export const LINE_START = "<!-- onrails-insights ";
/**
 * The comment form on one line. [^\r\n] and not ".": a dot stops at U+2028 and U+2029, which JSON.stringify leaves as
 * they are, so a valid line holding one would be skipped without a word (#424).
 */
export const LINE_BODY = /<!-- onrails-insights (\{[^\r\n]*?\}) -->/g;

/** The comment form of a record, for a session that commits nothing (a reviewer). */
export function toLine(record) {
  // "--" can't appear inside an HTML comment, so it is escaped in the JSON.
  return `${LINE_START}${JSON.stringify(record).replaceAll("--", "-\\u002d")} -->`;
}

/** The first valid record in a comment's text, or null. */
export function parseLine(text) {
  for (const m of String(text).matchAll(LINE_BODY)) {
    try {
      const record = JSON.parse(m[1]);
      if (validate(record).length === 0) return record;
    } catch { /* not JSON: look at the next one */ }
  }
  return null;
}
