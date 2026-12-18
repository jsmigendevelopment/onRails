// The authority policy's reader (#2075): parses a docs/authority.toml text, and says who decides one action class and
// which rules said so. It only parses text: policy.mjs finds the file, reads git and prints. Stance: fail closed. A
// policy that can't be read whole is refused, and then every class reads as "owner"; a missing class, or a value that
// isn't a tier, reads as "owner" too.
import { parseToml } from "../../writing-for-people/scripts/prose-toml.mjs";

/** The tiers, least to most restrictive. */
export const TIERS = ["agent", "agent_with_audit", "family_coordinator", "owner"];
/** The lanes an issue's **Lane:** line names. */
export const LANES = ["tiny", "normal", "risky"];
/** A class, lane or other key: lower-case words joined by underscores. */
export const NAME = /^[a-z][a-z0-9_]*$/;
// The kit's text guard, as mark-check.mjs and insights-record.mjs use it (#386, #465): controls, format characters (a
// zero-width space, a bidi override or isolate) and line and paragraph separators. Tab and newlines are a file's own.
export const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const HIDDEN_IN_FILE = /(?![\t\n\r])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const MERGE_HOLDS = { require_exact_head: true, unknown_risk: "hold", unresolved_owner_question: "hold" };
const RESTRICTION_KEYS = ["class", "lane", "authority", "decision", "originator"];
const DECISION_FILE = /^docs\/decisions\/[A-Za-z0-9][\w.-]*\.md$/;

const rank = (party) => TIERS.indexOf(party);
const isTable = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const own = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined);
const shown = (value) => JSON.stringify(value) ?? String(value);

/** Why `table`'s keys can't be read, or null. Every key is a NAME, at every depth. */
function keyProblem(table, path) {
  for (const [key, value] of Object.entries(table)) {
    if (HIDDEN.test(key)) return `${path}${key}: a key holds a hidden or bidi character`;
    if (!NAME.test(key)) return `${path}${key}: a key must be lower-case words joined by underscores`;
    if (isTable(value)) {
      const why = keyProblem(value, `${path}${key}.`);
      if (why) return why;
    }
  }
  return null;
}

function restrictionProblem(r, i) {
  const where = `restriction ${i + 1}`;
  if (!isTable(r)) return `${where} must be a table`;
  const extra = Object.keys(r).find((k) => !RESTRICTION_KEYS.includes(k));
  if (extra) return `${where} has a key other than ${RESTRICTION_KEYS.join(", ")}: ${extra}`;
  if (typeof r.class !== "string" || !NAME.test(r.class)) return `${where} needs a class`;
  if (r.lane !== undefined && (typeof r.lane !== "string" || !NAME.test(r.lane))) return `${where}: its lane must be a name`;
  if (!TIERS.includes(r.authority)) return `${where} needs an authority, one of ${TIERS.join(", ")}`;
  if (typeof r.decision !== "string" || !DECISION_FILE.test(r.decision)) return `${where} needs its provenance: decision = "docs/decisions/<id>.md"`;
  if (typeof r.originator !== "string" || !r.originator.trim() || HIDDEN.test(r.originator)) return `${where} needs its provenance: the decision's originator`;
  return null;
}

/** Why a parsed policy is refused, or null. */
function structureProblem(data) {
  const extra = Object.keys(data).find((k) => !["schema", "authority", "merge", "restriction"].includes(k));
  if (extra) return `unknown key ${extra}`;
  if (data.schema !== 1) return "schema must be 1";
  if (!isTable(data.authority)) return "[authority] is missing";
  for (const [name, value] of Object.entries(data.authority)) {
    if (isTable(value) && Object.values(value).some(isTable)) return `authority.${name} nests too deep`;
  }
  const merge = data.merge ?? {};
  if (!isTable(merge)) return "merge must be a table";
  for (const key of Object.keys(merge)) {
    if (!Object.hasOwn(MERGE_HOLDS, key)) return `unknown key merge.${key}`;
    if (merge[key] !== MERGE_HOLDS[key]) return `merge.${key} must be ${shown(MERGE_HOLDS[key])}`;
  }
  const restrictions = data.restriction ?? [];
  if (!Array.isArray(restrictions)) return "restriction must be an array of tables: [[restriction]]";
  for (const [i, r] of restrictions.entries()) {
    const why = restrictionProblem(r, i);
    if (why) return why;
  }
  return null;
}

/**
 * A policy from its text: { source, authority, restrictions } or, when it can't be read whole, { source, refused }.
 * `source` names the file in every rule the policy gives.
 */
export function readPolicy(text, source) {
  const body = String(text).replace(/^﻿/, "");
  const lineOf = (i) => body.slice(0, i).split("\n").length;
  const hidden = HIDDEN_IN_FILE.exec(body);
  if (hidden) return { source, refused: `line ${lineOf(hidden.index)} holds a hidden or bidi character (U+${hidden[0].codePointAt(0).toString(16).toUpperCase().padStart(4, "0")})` };
  // The TOML reader builds plain objects, so a __proto__ key would reach Object.prototype (#2306). The plain spelling
  // is refused before it parses; a quoted or escaped one is caught after it, by the prototype check and ownTree().
  if (body.includes("__proto__")) return { source, refused: `line ${lineOf(body.indexOf("__proto__"))} names __proto__` };
  let data;
  try {
    data = ownTree(parseUnpolluted(body), "");
  } catch (error) {
    return { source, refused: parseRefusal(error) };
  }
  const why = keyProblem(data, "") ?? structureProblem(data);
  if (why) return { source, refused: why };
  return { source, authority: data.authority, restrictions: data.restriction ?? [] };
}

class Refusal extends Error {}
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const RESERVED_KEY = /"(__proto__|constructor|prototype)" is not allowed as a key/;

/** Why a parse failed. The TOML reader refuses a quoted or escaped reserved key itself (#2306), so the refusal says
 * what that key would have reached. */
function parseRefusal(error) {
  if (error instanceof Refusal) return error.message;
  if (RESERVED_KEY.test(error.message)) return `it names a key that would reach Object.prototype (${error.message})`;
  return `it isn't valid TOML (${error.message})`;
}

/** The parser's tree, or a Refusal when parsing added a key to Object.prototype. Any key it added is deleted again,
 * so the rest of this process reads clean objects. */
function parseUnpolluted(body) {
  const before = new Set(Reflect.ownKeys(Object.prototype));
  try {
    return parseToml(body);
  } finally {
    const added = Reflect.ownKeys(Object.prototype).filter((key) => !before.has(key));
    for (const key of added) delete Object.prototype[key];
    // A throw in finally replaces the parser's result or error: a polluting text is refused either way.
    if (added.length) throw new Refusal(`it wrote ${added.map(String).join(", ")} onto Object.prototype through a __proto__ key`);
  }
}

/** A copy of the parsed tree with its own keys only, every table with a null prototype, so no read inherits a value.
 * Throws a Refusal on a __proto__, constructor or prototype key at any depth. */
function ownTree(value, path) {
  if (Array.isArray(value)) return value.map((item, i) => ownTree(item, `${path}[${i + 1}].`));
  if (value === null || typeof value !== "object") return value;
  const copy = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || RESERVED.has(key)) throw new Refusal(`${path}${String(key)}: a key may not be __proto__, constructor or prototype`);
    copy[key] = ownTree(value[key], `${path}${key}.`);
  }
  return copy;
}

/** One rule from a value that should be a tier: a value that isn't one reads as "owner". */
function tierRule(value, rule, source) {
  if (TIERS.includes(value)) return { party: value, rule: `${rule} = ${shown(value)}`, source };
  return { party: "owner", rule: `${rule} = ${shown(value)} isn't a tier: fail closed`, source };
}

/** The class's own rule, for a lane or none. */
function classRule(policy, name, lane) {
  const { authority, source } = policy;
  const value = own(authority, name);
  if (value === undefined) return { party: "owner", rule: `no rule for ${name}: fail closed`, source };
  if (!isTable(value)) return tierRule(value, `authority.${name}`, source);
  if (lane && Object.hasOwn(value, lane)) return tierRule(value[lane], `authority.${name}.${lane}`, source);
  if (name === "merge") return { party: "owner", rule: `merge.unknown_risk = "hold": ${lane ? `no rule for lane ${lane}` : "no lane given"}`, source };
  return { party: "owner", rule: `no rule for ${name} ${lane ? `in lane ${lane}` : "without a lane"}: fail closed`, source };
}

const label = (originator, personOnly) => (personOnly(originator) ? "person-originated" : "agent-originated: the person can lift it in one ruling");

/**
 * Who decides `name` (in `lane`, if given) under `policy`: { party, rules }, each rule { party, rule, source, decides }.
 * Every rule that applies is listed; the most restrictive decides. A restriction for a lane applies when no lane is
 * given. `personOnly` is full-row.mjs's originator check.
 */
export function decide(policy, name, lane, personOnly) {
  const rules = [];
  if (policy.refused) rules.push({ party: "owner", rule: `the policy is refused (${policy.refused}): fail closed`, source: policy.source });
  else {
    rules.push(classRule(policy, name, lane));
    policy.restrictions.forEach((r, i) => {
      if (r.class !== name || (r.lane && lane && r.lane !== lane)) return;
      rules.push({ party: r.authority, rule: `restriction ${i + 1} = ${shown(r.authority)}`, source: `${policy.source}; decision ${r.decision}, ${label(r.originator, personOnly)}` });
    });
  }
  const party = TIERS[Math.max(...rules.map((r) => rank(r.party)))];
  return { party, rules: rules.map((r) => ({ ...r, decides: r.party === party })) };
}

/** Every class and lane either policy names, with the kit's own, so a change can be compared case by case. */
function cases(policies) {
  const names = new Set();
  const lanes = new Set(LANES);
  for (const p of policies.filter((x) => !x.refused)) {
    for (const [name, value] of Object.entries(p.authority)) {
      names.add(name);
      if (isTable(value)) for (const lane of Object.keys(value)) lanes.add(lane);
    }
    for (const r of p.restrictions) names.add(r.class), r.lane && lanes.add(r.lane);
  }
  return [...names].flatMap((name) => [undefined, ...lanes].map((lane) => ({ name, lane })));
}

/** Each class and lane that `after` gives less restrictive authority than `before`: { name, lane, from, to }. */
export function widened(before, after, personOnly) {
  const found = [];
  for (const { name, lane } of cases([before, after])) {
    // A class widened for every lane is named once.
    if (lane && found.some((w) => w.name === name && !w.lane)) continue;
    const [from, to] = [decide(before, name, lane, personOnly).party, decide(after, name, lane, personOnly).party];
    if (rank(to) < rank(from)) found.push({ name, lane, from, to });
  }
  return found;
}
