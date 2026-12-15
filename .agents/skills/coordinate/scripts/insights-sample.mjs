// The insights writer's usage object (#2079, decision 2079-1): a plan's utilisation before and after a run, read from
// the samples file the profile names, and the token counts from the run's own codex or claude JSON output. It only
// reads and records: nothing here stops, slows, switches or reports anything. Only insights.mjs imports it.
//   [usage] samples = "~/<path>.jsonl"   one JSON row per line: {"at": "<ISO time with zone>", "account_alias": "<alias>",
//                                       "window": "five_hour"|"seven_day", "util": <0 to 100>}. Absolute or ~/ only.
//   [usage] account = "<alias>"          the alias when the caller passes no usage.account_alias=
//   [usage] window = "seven_day"         the window when the caller passes no usage.window= (five_hour by default)
// docs/profile.toml of the checkout first, then ~/.onrails/profile.toml, key by key.
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { WINDOWS } from "./insights-usage.mjs";

/** The usage.<key>= pairs a caller may pass. */
const GIVEN = ["account_alias", "window", "concurrent_runs", "codex_json", "claude_json"];
const KINDS = ["job", "check"];
const MAX_BYTES = 16 * 1024 * 1024;
/** A before sample older than this, before the start, says nothing about the run. */
const BEFORE_MINUTES = 60;
const REASON_CAP = 200;
const ZONE = /(?:Z|[+-]\d{2}:\d{2})$/;

/** Splits usage.<key>=<value> pairs from the rest. Throws on an unknown key, a repeat, or a bare usage=. */
export function usagePairs(pairs) {
  const given = {};
  const rest = [];
  for (const pair of pairs) {
    const eq = pair.indexOf("=");
    const name = eq < 0 ? pair : pair.slice(0, eq);
    if (name === "usage") throw new Error("usage: set by the writer from usage.<key>= pairs and the samples file, not passed");
    if (!name.startsWith("usage.")) { rest.push(pair); continue; }
    const key = name.slice("usage.".length);
    if (!GIVEN.includes(key)) throw new Error(`${name}: not a usage key; pass ${GIVEN.map((k) => `usage.${k}=`).join(", ")}`);
    if (Object.hasOwn(given, key)) throw new Error(`${name}: passed twice`);
    given[key] = pair.slice(eq + 1);
  }
  return { rest, given };
}

/** The [usage] table's string values in one profile file, or {} when it has none. */
function profileTable(file) {
  let text;
  try { text = readFileSync(file, "utf8"); } catch { return {}; }
  const body = text.split(/^\s*\[usage\]\s*(?:#.*)?$/m)[1]?.split(/^\s*\[/m)[0] ?? "";
  const table = {};
  for (const [, key, value] of body.matchAll(/^\s*(samples|account|window)\s*=\s*"([^"\\]*)"\s*(?:#.*)?$/gm)) table[key] ??= value;
  return table;
}

function profile(root) {
  const files = [...(root ? [join(root, "docs", "profile.toml")] : []), join(homedir(), ".onrails", "profile.toml")];
  const merged = {};
  for (const table of files.map(profileTable)) for (const [k, v] of Object.entries(table)) merged[k] ??= v;
  return merged;
}

const time = (text) => (typeof text === "string" && ZONE.test(text) ? Date.parse(text) : Number.NaN);

/** The rows of the samples file for one alias and window, as { t, util }, or { reason } when it can't be read. */
function rows(path, alias, window) {
  if (path === undefined) return { reason: "no sampler" };
  const file = path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
  if (!isAbsolute(file)) return { reason: "the samples path isn't absolute" };
  let text;
  try {
    // A device or a pipe (/dev/zero) never ends: only a plain file is read.
    const stat = statSync(file);
    if (!stat.isFile()) return { reason: "the samples path isn't a plain file" };
    if (stat.size > MAX_BYTES) return { reason: "the samples file is over 16 MB" };
    text = readFileSync(file, "utf8");
  } catch (e) {
    return { reason: `the samples file can't be read (${e.code || "error"})` };
  }
  const found = [];
  for (const line of text.split("\n")) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (!row || row.account_alias !== alias || row.window !== window) continue;
    const t = time(row.at);
    if (Number.isFinite(t) && typeof row.util === "number" && row.util >= 0 && row.util <= 100) found.push({ t, util: row.util });
  }
  return { found };
}

/** The before and after samples of a run from start to end (ms), and why one is missing. */
function pick(found, start, end) {
  const newest = (ok) => found.filter(ok).reduce((a, b) => (a && a.t >= b.t ? a : b), null);
  const before = Number.isFinite(start) ? newest((r) => r.t <= start && r.t >= start - BEFORE_MINUTES * 60000) : null;
  const after = Number.isFinite(start) ? newest((r) => r.t > start && r.t <= end) : null;
  const reasons = [];
  if (!Number.isFinite(start)) reasons.push("no started time");
  else {
    if (!before) reasons.push(`no sample for this account in the ${BEFORE_MINUTES} minutes before the start`);
    if (!after) reasons.push("no sample for this account since the start");
  }
  return { before, after, reasons };
}

const whole = (v) => Number.isSafeInteger(v) && v >= 0;

/** A run's JSON output, read whole. Throws naming the pair: the caller passed a file that isn't there or is too big. */
function readOutput(path, what) {
  let stat;
  try { stat = statSync(path); } catch (e) { throw new Error(`usage.${what}: can't read the file (${e.code || "error"})`); }
  if (!stat.isFile()) throw new Error(`usage.${what}: not a plain file`);
  if (stat.size > 4 * MAX_BYTES) throw new Error(`usage.${what}: the file is over 64 MB`);
  return readFileSync(path, "utf8");
}

function jsonRows(text) {
  try {
    const all = JSON.parse(text);
    return Array.isArray(all) ? all : [all];
  } catch {
    return text.split("\n").flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
  }
}

/** Codex's turn.completed counts, summed over the run's turns (codex exec --json). */
function codexTokens(text) {
  const turns = jsonRows(text).filter((e) => e?.type === "turn.completed" && e.usage && typeof e.usage === "object");
  if (!turns.length) return { reason: "no turn.completed event in the codex output" };
  const sum = (key) => turns.reduce((n, e) => (n === null || !whole(e.usage[key]) ? null : n + e.usage[key]), 0);
  const tokens = { input: sum("input_tokens"), cached_input: sum("cached_input_tokens"), cache_creation: null, output: sum("output_tokens"), reasoning: null, semantics: "codex-turn-completed" };
  if (turns.some((e) => e.usage.reasoning_output_tokens !== undefined)) tokens.reasoning = sum("reasoning_output_tokens");
  return { tokens };
}

/** The last result event's counts in Claude's --output-format json or stream-json output. */
function claudeTokens(text) {
  const result = jsonRows(text).filter((e) => e?.type === "result" && e.usage && typeof e.usage === "object").at(-1);
  if (!result) return { reason: "no result event with token counts in the claude output" };
  const u = result.usage;
  const n = (key) => (whole(u[key]) ? u[key] : null);
  return { tokens: { input: n("input_tokens"), cached_input: n("cache_read_input_tokens"), cache_creation: n("cache_creation_input_tokens"), output: n("output_tokens"), reasoning: null, semantics: "claude-result" } };
}

function tokensFrom(given) {
  if (given.codex_json !== undefined && given.claude_json !== undefined) throw new Error("usage.codex_json and usage.claude_json: pass one, the tool the run used");
  if (given.codex_json !== undefined) return codexTokens(readOutput(given.codex_json, "codex_json"));
  if (given.claude_json !== undefined) return claudeTokens(readOutput(given.claude_json, "claude_json"));
  return null;
}

/**
 * The usage object for `record`, or undefined when no account alias is passed or set in the profile. Throws a message
 * that names the field on a bad pair. The alias itself is checked by validate (insights-usage.mjs), before any write.
 */
export function usageFor(record, given, root) {
  const passed = Object.keys(given).length > 0;
  if (!KINDS.includes(record.kind)) {
    if (passed) throw new Error(`usage: only on a ${KINDS.join(" or ")} record`);
    return undefined;
  }
  const settings = profile(root);
  const alias = given.account_alias ?? settings.account;
  if (alias === undefined) {
    if (passed) throw new Error("usage.account_alias: required with the other usage.<key>= pairs, or set [usage] account in the profile");
    return undefined;
  }
  const window = given.window ?? settings.window ?? "five_hour";
  if (!WINDOWS.includes(window)) throw new Error(`usage.window: must be one of ${WINDOWS.join(", ")}`);
  const usage = { account_alias: alias, window };
  const read = rows(settings.samples, alias, window);
  const start = time(record.started ?? (record.outcome === "started" ? record.at : undefined));
  const { before, after, reasons } = read.found ? pick(read.found, start, time(record.ended ?? record.at)) : { before: null, after: null, reasons: [read.reason] };
  Object.assign(usage, {
    util_before: before?.util ?? null, util_after: after?.util ?? null,
    sampled_at_before: before ? new Date(before.t).toISOString() : null, sampled_at_after: after ? new Date(after.t).toISOString() : null,
    source: read.found ? "samples-file" : null,
  });
  const tokens = tokensFrom(given);
  if (tokens) {
    usage.tokens = tokens.tokens ?? null;
    if (tokens.reason) reasons.push(tokens.reason);
  }
  if (given.concurrent_runs !== undefined) {
    if (!/^[1-9]\d{0,5}$/.test(given.concurrent_runs)) throw new Error("usage.concurrent_runs: a whole number from 1, this run included");
    usage.concurrent_runs = Number(given.concurrent_runs);
  }
  if (reasons.length) usage.unknown_reason = reasons.join("; ").slice(0, REASON_CAP);
  return usage;
}
