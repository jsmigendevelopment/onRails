#!/usr/bin/env node
// #2367: decides whether an issue or fix job may start, before the launcher spends a worker on it. Run it from the
// launcher, once per request:
//   node launch-preflight.mjs <request.json> [--store <dir>]
// The request holds typed facts the launcher gathered (see REQUEST below; unknown fields are refused). It prints one
// JSON line and exits 0 to launch (this call now holds the reservation, so start the worker), 1 when a check refuses
// it (the reasons say why), 3 when the same request is already reserved (its first receipt is printed; start nothing),
// 2 on bad input. Unknown facts never refuse: an unconfirmed risk, dependency or need launches.
// Two identical requests run once: the reservation is a file created with O_EXCL, keyed by the whole request, the
// runner's fingerprint and the policy version, so a changed input or runner is a fresh evaluation. A retry of the same
// inputs needs a new assignment generation. Replay and controls: cli/test/fixtures/launch-preflight/README.md.
import { createHash } from "node:crypto";
import { mkdirSync, openSync, readFileSync, realpathSync, writeSync, closeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Bumped when a rule changes, so a reservation made under old rules never answers for new ones. */
export const POLICY_VERSION = 1;
const USAGE = "Usage: launch-preflight.mjs <request.json> [--store <dir>]";

const oneOf = (...values) => (v) => values.includes(v);
const isInt = (v) => Number.isInteger(v) && v > 0;
const isText = (v) => typeof v === "string" && /^[a-z0-9][a-z0-9:./-]{0,79}$/i.test(v);
const isBool = (v) => typeof v === "boolean";
const listOf = (shape) => (v) => Array.isArray(v) && v.every((row) => fits(row, shape));
const textList = (v) => Array.isArray(v) && v.every(isText);

const PREREQUISITE = { item: isInt, effect: oneOf("blocks-start", "blocks-merge", "satisfied", "legacy", "unknown"), state: oneOf("open", "held", "done") };
const REQUEST = {
  project: isText,
  kind: oneOf("issue", "fix"),
  item: isInt,
  revision: isText,
  generation: isInt,
  branch: isText,
  lane: oneOf("risky", "normal", "unknown"),
  threats: oneOf("complete", "incomplete", "absent"),
  prerequisites: listOf(PREREQUISITE),
  work: (v) => fits(v, { state: oneOf("open", "closed"), held: isBool, deferred: isBool, openPrs: listOf({ closesItem: isBool }) }),
  commits: listOf({ identity: oneOf("linked", "unlinked") }),
  findings: listOf({ revision: isText, trusted: isBool, actionable: isBool }),
  requires: textList,
  runner: (v) => fits(v, { id: isText, capabilities: textList }),
  policy: (v) => fits(v, { riskyByDefault: isBool, legacyDependsOn: oneOf("ignore", "blocks-start") }),
};

/** True when `value` is an object with exactly the keys of `shape`, each passing its check. */
function fits(value, shape) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length === Object.keys(shape).length && keys.every((key) => Object.hasOwn(shape, key) && shape[key](value[key]));
}

/** Throws naming the first missing, unknown or malformed field, so a launcher can't pass facts the rules don't read. */
export function validate(request) {
  if (!request || typeof request !== "object" || Array.isArray(request)) throw new Error("the request must be a JSON object");
  for (const key of Object.keys(request)) if (!Object.hasOwn(REQUEST, key)) throw new Error(`unknown field "${key}"`);
  for (const [key, check] of Object.entries(REQUEST)) {
    if (!Object.hasOwn(request, key)) throw new Error(`missing field "${key}"`);
    if (!check(request[key])) throw new Error(`field "${key}" is malformed`);
  }
  return request;
}

// Each rule returns the reasons it refuses for, or none. A rule refuses only on a fact it can confirm.
const RULES = [
  function threatList(r) {
    const risky = r.lane === "risky" || (r.lane === "unknown" && r.policy.riskyByDefault);
    return r.kind === "issue" && risky && r.threats !== "complete" ? [{ code: "threat-list-missing", detail: `risky issue, threat list ${r.threats}` }] : [];
  },
  function prerequisites(r) {
    const blocksStart = (p) => p.effect === "blocks-start" || (p.effect === "legacy" && r.policy.legacyDependsOn === "blocks-start");
    return r.prerequisites.filter((p) => blocksStart(p) && p.state !== "done")
      .map((p) => ({ code: "prerequisite-open", detail: `#${p.item} blocks the start and is ${p.state}` }));
  },
  function capabilities(r) {
    const has = new Set(r.runner.capabilities);
    const missing = r.requires.filter((need) => !has.has(need));
    return missing.length ? [{ code: "capability-missing", detail: `runner ${r.runner.id} lacks ${missing.join(", ")}` }] : [];
  },
  function available(r) {
    const why = [r.work.state === "closed" && "closed", r.work.held && "held", r.work.deferred && "deferred",
      r.kind === "issue" && r.work.openPrs.some((pr) => pr.closesItem) && "an open pull request already closes it"].filter(Boolean);
    return why.length ? [{ code: "item-unavailable", detail: why.join(", ") }] : [];
  },
  function ownership(r) {
    const branch = new RegExp(`^(feat|fix|chore)/${r.item}-[a-z0-9][a-z0-9-]*$`);
    const out = branch.test(r.branch) ? [] : [{ code: "branch-invalid", detail: `branch is not feat/${r.item}-<name> or fix/${r.item}-<name>` }];
    const unlinked = r.commits.filter((c) => c.identity === "unlinked").length;
    return unlinked ? [...out, { code: "identity-unlinked", detail: `${unlinked} commit(s) with no linked account` }] : out;
  },
  function finding(r) {
    const current = r.findings.some((f) => f.revision === r.revision && f.trusted && f.actionable);
    return r.kind === "fix" && !current ? [{ code: "finding-missing", detail: `no trusted actionable finding for ${r.revision}` }] : [];
  },
];

/** The checks alone, no store: { decision: "launch" | "refuse", reasons }. */
export function classify(request) {
  validate(request);
  const reasons = RULES.flatMap((rule) => rule(request));
  return { decision: reasons.length ? "refuse" : "launch", reasons };
}

/** JSON with sorted keys, so the same facts always give the same digest. */
const canonical = (value) => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`
  : JSON.stringify(value);
const sha = (text) => createHash("sha256").update(text).digest("hex");

/** The reservation key: the request's own facts, the runner's fingerprint and the policy version. */
export function launchKey(request) {
  const { runner, ...facts } = request;
  const runnerPrint = sha(canonical({ id: runner.id, capabilities: [...runner.capabilities].sort() }));
  return sha(canonical({ facts: sha(canonical(facts)), runner: runnerPrint, policy: POLICY_VERSION }));
}

/**
 * Checks the request, then reserves it in `store`. Only the call that creates the reservation gets "launch"; any
 * other call with the same key gets "duplicate" and the first receipt, even while that launch is still running.
 */
export function preflight(request, { store, now = () => new Date().toISOString() }) {
  const result = classify(request);
  if (result.decision === "refuse") return result;
  const key = launchKey(request), path = join(store, `${key}.json`);
  const receipt = { key, project: request.project, kind: request.kind, item: request.item, revision: request.revision,
    generation: request.generation, runner: request.runner.id, reservedAt: now() };
  mkdirSync(store, { recursive: true });
  let fd;
  try {
    fd = openSync(path, "wx");
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    return { decision: "duplicate", reasons: [], receipt: readReceipt(path) };
  }
  try {
    writeSync(fd, `${JSON.stringify(receipt)}\n`);
  } finally {
    closeSync(fd);
  }
  return { decision: "launch", reasons: [], receipt };
}

/** The first caller may still be writing it: an empty or partial file is a reservation without its receipt yet. */
function readReceipt(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) return { pending: true };
    throw error;
  }
}

export function main(args, { home = homedir() } = {}) {
  const [file, flag, dir, ...rest] = args;
  if (!file || file.startsWith("-") || rest.length || (flag !== undefined && (flag !== "--store" || !dir))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  let request;
  try {
    request = validate(JSON.parse(readFileSync(file, "utf8")));
  } catch (error) {
    process.stderr.write(`launch-preflight: ${error.message}\n${USAGE}\n`);
    return 2;
  }
  const result = preflight(request, { store: dir ?? join(home, ".onrails", "launch-preflight") });
  process.stdout.write(`${JSON.stringify(result)}\n`);
  return { launch: 0, refuse: 1, duplicate: 3 }[result.decision];
}

/** True when node started this file, also through a symlinked file or folder: import.meta.url is the real path. */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
