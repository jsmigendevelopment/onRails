// A run record's optional `usage` object (#2079, decision 2079-1): a plan's utilisation before and after the run, per
// account alias, and the token counts the tool reported. For measurement only: nothing in the kit acts on it, and
// cli/test/insights-usage.test.mjs fails any kit script but the writer that reads into it. This is the master copy;
// scripts/sync-skills.mjs copies it wherever insights-record.mjs goes, which imports it. Plain Node 22, no dependencies.

/** The windows a sample names. */
export const WINDOWS = ["five_hour", "seven_day"];
/** Where the utilisation came from: the samples file the profile names. */
export const SOURCES = ["samples-file"];
/** What the token counts mean: codex's turn.completed events summed, or Claude's result event. */
export const SEMANTICS = ["codex-turn-completed", "claude-result"];
const TOKEN_KEYS = ["input", "cached_input", "cache_creation", "output", "reasoning", "semantics"];
const KEYS = ["account_alias", "window", "util_before", "util_after", "sampled_at_before", "sampled_at_after", "source", "tokens", "concurrent_runs", "unknown_reason"];
/** The fields that are null when unknown, and then need unknown_reason. */
const KNOWABLE = ["util_before", "util_after", "sampled_at_before", "sampled_at_after", "source", "tokens"];
const REASON_CAP = 200;

// An alias is a short label, as [accounts.<key>] names one: never an email, a config path or a token. A token prefix or
// a long run of letters and digits reads as a token; fail closed and the person picks a shorter label.
const ALIAS = /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/;
const TOKEN_PREFIX = /^(?:sk|pk|rk|ghp|gho|ghu|ghs|ghr|github_pat|glpat|xox[abeoprs]|akia|ya29|eyj)(?:[-_]|$)/i;
const LONG_RUN = /[A-Za-z0-9]{16,}/;

/**
 * Why `alias` can't name an account in a record, or null. The message never repeats the value, so a token or an email
 * passed by mistake doesn't reach a log either.
 */
export function aliasProblem(alias) {
  const what = "usage.account_alias: refused";
  if (typeof alias !== "string" || alias === "") return `${what}: must be a short label`;
  if (alias.includes("@")) return `${what}: it looks like an email address; use a short label such as work or personal`;
  if (/[/\\]/.test(alias) || alias.startsWith("~") || alias.startsWith(".")) return `${what}: it looks like a path; use a short label such as work or personal`;
  if (TOKEN_PREFIX.test(alias) || LONG_RUN.test(alias)) return `${what}: it looks like a token; use a short label such as work or personal`;
  if (!ALIAS.test(alias)) return `${what}: a label is 1 to 24 letters, digits, - or _, starting with a letter or digit`;
  return null;
}

/** Exactly what toISOString writes. */
const isoUtc = (at) => typeof at === "string" && !Number.isNaN(Date.parse(at)) && new Date(at).toISOString() === at;
const count = (v) => v === null || (Number.isSafeInteger(v) && v >= 0);
const util = (v) => v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100);
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
// A reason is read by people, so no control or line-break character. The writer's reasons never hold an email, a path
// or a token, so a record that does was written by hand: refused, like a leaky alias.
const BAD_TEXT = /[\u0000-\u001f\u007f\u0085\u2028\u2029]/;
const LEAKY = /[@/\\]|\b(?:sk|ghp|gho|ghu|ghs|ghr|github_pat|glpat|xox[abeoprs])[-_]/i;

function tokenProblems(tokens) {
  if (tokens === null) return [];
  if (!plain(tokens)) return ["usage.tokens: must be an object or null"];
  const errors = Object.keys(tokens).filter((k) => !TOKEN_KEYS.includes(k)).map((k) => `usage.tokens.${k}: not a field of usage.tokens`);
  for (const k of TOKEN_KEYS.slice(0, -1)) if (!count(tokens[k])) errors.push(`usage.tokens.${k}: must be a whole number or null`);
  if (!SEMANTICS.includes(tokens.semantics)) errors.push(`usage.tokens.semantics: must be one of ${SEMANTICS.join(", ")}`);
  return errors;
}

/** The problems with a record's usage object, each starting with the field's name. Empty when it is valid or absent. */
export function usageProblems(record) {
  const u = record.usage;
  if (u === undefined) return [];
  if (!plain(u)) return ["usage: must be an object"];
  const errors = Object.keys(u).filter((k) => !KEYS.includes(k)).map((k) => `usage.${k}: not a field of usage`);
  const alias = aliasProblem(u.account_alias);
  if (alias) errors.push(alias);
  if (!WINDOWS.includes(u.window)) errors.push(`usage.window: must be one of ${WINDOWS.join(", ")}`);
  for (const k of ["util_before", "util_after"]) if (!util(u[k])) errors.push(`usage.${k}: must be a number from 0 to 100, or null`);
  for (const k of ["sampled_at_before", "sampled_at_after"]) if (u[k] !== null && !isoUtc(u[k])) errors.push(`usage.${k}: must be a UTC ISO time or null`);
  if (u.source !== null && !SOURCES.includes(u.source)) errors.push(`usage.source: must be ${SOURCES.join(", ")} or null`);
  for (const k of KNOWABLE.slice(0, -1)) if (!Object.hasOwn(u, k)) errors.push(`usage.${k}: required (null when unknown)`);
  if (Object.hasOwn(u, "tokens")) errors.push(...tokenProblems(u.tokens));
  if (u.concurrent_runs !== undefined && !(Number.isSafeInteger(u.concurrent_runs) && u.concurrent_runs >= 1)) errors.push("usage.concurrent_runs: must be a whole number from 1");
  const reason = u.unknown_reason;
  if (reason !== undefined && (typeof reason !== "string" || reason === "" || reason.length > REASON_CAP || BAD_TEXT.test(reason))) {
    errors.push(`usage.unknown_reason: must be text of up to ${REASON_CAP} characters on one line`);
  } else if (typeof reason === "string" && (LEAKY.test(reason) || LONG_RUN.test(reason))) {
    errors.push("usage.unknown_reason: refused: it holds an email, a path or a token's shape");
  }
  if (reason === undefined && KNOWABLE.some((k) => u[k] === null)) errors.push("usage.unknown_reason: required when a value is null");
  return errors;
}
