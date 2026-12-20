// The insights record format (#329, part of #281): one small JSON file per event in docs/insights/<yyyy-mm-dd>/.
// This is the master copy. scripts/sync-skills.mjs copies it to the coordinate skill (next to insights.mjs, the writer)
// and to cli/src, because skill scripts can't import each other. Plain Node 22, no dependencies.
// Format and kinds: .agents/skills/coordinate/references/insights.md.
import { randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { usageProblems } from "./insights-usage.mjs";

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

// A field spec: type (int, num, str, bool, list, obj), required, and for str an optional list of values or a pattern.
const int = (req = true) => ({ type: "int", req });
const num = (req = true) => ({ type: "num", req });
const str = (req = true, values) => ({ type: "str", req, values });
const bool = (req = true) => ({ type: "bool", req });
// A list holds text items, except check's commands, whose objects checkCommands checks.
const list = (req = true, items = "text") => ({ type: "list", req, items });
// A run's optional usage object (#2079): insights-usage.mjs's usageProblems checks it, in validate.
const used = { type: "obj", req: false };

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
const SEND_BACKS = ["size", "review-must", "checks", "infra", "process", "claim-mismatch"];
/** The outcomes a send-back may come with: a run that passed or finished sent nothing back. */
const SENT_BACK = ["fail", "failed", "stopped", "handed-off"];

/** How much of the gate a `check` record's run covered (#2262): the full checks, or build and typecheck only. */
export const CHECK_SCOPES = ["full", "build"];

export const KINDS = {
  // lines is a size-check record's counted lines of the head it checked (#427). The RETIRED fields are read-only text.
  job: {
    outcome: str(true, OUTCOMES), started: str(false), ended: str(false), send_back: str(false, SEND_BACKS), lines: int(false),
    ...Object.fromEntries(RETIRED.map((name) => [name, str(false)])), usage: used,
  },
  // state, fence and a null failed_step come from the local gate's mark-check.mjs --record (#331, decision 331-1).
  // scope (#2262) says how much ran: `full`, or `build` for build and typecheck only. A record with none is from before
  // it and was a full run. saved-pass.mjs counts only a full one.
  check: {
    commands: list(true, "object"), failed_step: { type: "str", req: false, nullable: true }, flaky_rerun: bool(false),
    state: str(false, ["success", "failure"]), fence: str(false), scope: str(false, CHECK_SCOPES), usage: used,
  },
  review: { round: int(), verdict: str(true, ["pass", "changes"]), must: int(), nice: int(), categories: list(false) },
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

/** The profile switch that keeps model names out of records and posted verdicts (#1935), as people write it. */
export const MODEL_SWITCH = '[insights] model = "unknown"';
/** The writer's model_from while the switch is on. */
export const MODEL_FROM_PROFILE = "profile-forbids-model-names";
// A vendor model ID: claude-<family>-<version> in either order, with any host prefix, and gpt-<n> or gemini-<n>. The tool
// name claude-code is none.
export const MODEL_ID = /\bclaude-(?:\d+(?:[.-]\d+)*-)?(?:opus|sonnet|haiku|fable)(?![a-z])|\b(?:gpt|gemini)-\d/i;

// A model's display name (#1940): a family word directly followed by a version number, as in "<Family> 4.5". A bare family
// word, claude-code and the Generated-by footer name no version, so they pass.
export const MODEL_NAME = /\b(?:opus|sonnet|haiku|fable)(?:[\s-]+v?|v)?\d/i;

// A TOML table header, [name] or [[name]], spaces and indent allowed.
const HEADER = /^\s*(\[\[?)\s*(.*?)\s*\]\]?\s*(?:#.*)?$/;
// The switch's key in [insights], bare or quoted, and its one readable value.
const MODEL_KEY = /^\s*(["']?)model\1\s*=\s*(.*?)\s*$/;
const SWITCH_VALUE = /^"unknown"\s*(?:#.*)?$/;
// A string, so prose that names insights or model sets nothing; a quoted insights or model key keeps its word. A key
// spelled with escapes (["insights"]) is one a reader would miss, so a key part refuses it.
const STRING = /"(?:[^"\\]|\\.)*"|'[^']*'/g;
const ESCAPES = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" };
const escaped = (_, u, big, c) => (u || big ? String.fromCodePoint(Number.parseInt(u || big, 16) || 0xfffd) : (ESCAPES[c] ?? c));
const stringText = (s) => (s[0] === "'" ? s.slice(1, -1) : s.slice(1, -1).replace(/\\(?:u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|(.))/g, escaped));
const unreadable = () => new Error(`docs/profile.toml sets [insights] model in a form this can't read: write it as ${MODEL_SWITCH}`);
const unquote = (source, key = false) => source.replace(STRING, (s) => {
  const word = stringText(s);
  if (!/^(?:insights|model)$/.test(word)) return '""';
  if (key && s[0] === '"' && s.includes("\\")) throw unreadable();
  return word;
});
const keyParts = (name) => unquote(name, true).split(".").map((part) => part.trim());
// The key of a `key = value` line, strings and dots included.
const KEY = /^\s*(?:(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s=.]+)\s*\.?\s*)+(?==)/;
// `model` as a whole word, not model-name.
const MODEL_WORD = /(?<![\w-])model(?![\w-])/;

/**
 * Whether docs/profile.toml's text turns MODEL_SWITCH on. Throws when it might set an insights model any other way
 * (another value, a dotted key, an inline table, an [insights.model] table, [[insights]]): that fails closed rather than
 * reading as off. Other keys of [insights], such as model-name, are none of its business.
 */
export function forbidsModelNames(profile) {
  let table = "";
  let on = false;
  for (const line of profile.split(/\r?\n/)) {
    if (/^\s*(?:#|$)/.test(line)) continue;
    const header = HEADER.exec(line);
    if (header) {
      const path = keyParts(header[2]);
      table = header[1] === "[" ? path.join(".") : null;
      if (path[0] === "insights" && (header[1] === "[[" || path[1] === "model")) throw unreadable();
      continue;
    }
    const key = table === "insights" && MODEL_KEY.exec(line);
    if (key && SWITCH_VALUE.test(key[2])) {
      on = true;
      continue;
    }
    const keyText = KEY.exec(line)?.[0] ?? line;
    const [first, second] = keyParts(keyText);
    const sets = table === "insights"
      ? first === "model"
      : table === "" && first === "insights" && (second === "model" || (keyText !== line && second === undefined && MODEL_WORD.test(unquote(line.slice(keyText.length)))));
    if (sets) throw unreadable();
  }
  return on;
}

/** Whether `dir`'s .git is one git accepts as a checkout's: a folder with a HEAD file, or a file naming such a folder. */
function gitAccepts(dir) {
  const git = join(dir, ".git");
  try {
    if (statSync(git).isDirectory()) return statSync(join(git, "HEAD")).isFile();
    const target = /^gitdir: (.+)/.exec(readFileSync(git, "utf8"));
    return target !== null && statSync(join(resolve(dir, target[1].trim()), "HEAD")).isFile();
  } catch {
    return false;
  }
}

/** The nearest folder at or above `dir` that holds a .git git accepts: a checkout's root, found without running git. Null: none. */
export function checkoutRootAbove(dir) {
  for (let at = resolve(dir); ; at = dirname(at)) {
    if (gitAccepts(at)) return at;
    if (dirname(at) === at) return null;
  }
}

/** Whether the docs/profile.toml of the checkout at `root` turns MODEL_SWITCH on. Throws on a form it can't read. */
export function forbidsModelNamesAt(root) {
  try {
    return forbidsModelNames(readFileSync(join(root, "docs", "profile.toml"), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error.code ? new Error(`can't read docs/profile.toml (${error.code})`) : error;
  }
}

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
  if (record.kind === "job" || record.kind === "check") errors.push(...usageProblems(record));
  if (record.kind === "job" && record.lines !== undefined) errors.push(...sizeProblems(record));
  if (record.kind === "ask") errors.push(...askProblems(record));
  if (record.kind === "note" && !board && record.kind_of !== "went-right" && !(Array.isArray(record.links) && record.links.length)) {
    errors.push("links: required unless kind_of is went-right");
  }
  return errors;
}

/**
 * Why a check record's success proves no pass (#3141), or null. A success needs at least one command that passed and
 * none that failed: an empty or all-skipped list, or a red command beside it, is no proof. Only state success is held
 * to it, so a failure with every command skipped (a preflight refusal) stays recordable, and an optional skip beside a
 * pass stays a pass. The writer (writeProblems), mark-check.mjs --record and saved-pass.mjs share it. validate() never
 * runs it, so records already on main stay readable.
 */
export function unprovedSuccess(record) {
  if (!record || record.kind !== "check" || record.state !== "success") return null;
  const commands = Array.isArray(record.commands) ? record.commands : [];
  if (commands.some((c) => c?.result === "fail")) return "a command failed (result fail)";
  if (!commands.some((c) => c?.result === "pass")) return "no command ran and passed: each was skipped, or none was listed";
  return null;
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
  const unproved = unprovedSuccess(record);
  if (unproved) errors.push(`state: success, but ${unproved}`);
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
