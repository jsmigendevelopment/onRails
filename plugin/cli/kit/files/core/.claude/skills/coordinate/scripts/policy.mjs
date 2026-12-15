#!/usr/bin/env node
// The authority policy (#2075): who decides each class of action, read from one versioned file.
//   node policy.mjs check <action-class> [--lane <lane>] [--repo <dir>]
//     Prints the deciding party on its first line, then every rule that applies and its source. The most restrictive
//     rule decides. It reads <dir>/docs/authority.toml (default: this folder), or the kit's defaults when that file is
//     absent (../templates/authority.toml), and says so. A missing class, or a value that isn't a tier, reads as owner.
//   node policy.mjs check [<action-class>] --commit <rev> [--base <ref>] [--repo <dir>]
//     The change <rev>^..<rev> (or merge-base(<ref>, <rev>)..<rev>): any class or lane it gives less restrictive
//     authority is refused unless the change adds decision records under docs/decisions/ and every one is
//     person-originated (full-row.mjs's originator check). With a class, prints its decision under <rev>'s policy first.
//   node policy.mjs replay <records-dir>
//     Reads each *.json file there, one case or a list of cases, each { id, case, decision }. Two cases whose `case`
//     objects are identical (key order aside) with different decisions are printed together.
// Exit 0: decided, the change is allowed, or no case differs. 1: the policy is refused (every class reads as owner),
// the change widens without the person's record, or identical cases differ. 2: a usage, git or record error.
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { shown } from "./decision-signoff.mjs";
import { personOnly } from "./full-row.mjs";
import { HIDDEN, NAME, decide, readPolicy, widened } from "./policy-read.mjs";
import { git } from "./pr-size-trust.mjs";

const FILE = "docs/authority.toml";
const DEFAULTS = fileURLToPath(new URL("../templates/authority.toml", import.meta.url));
const ABSENT = `${FILE} is absent: the kit defaults apply`;
const SAFE_REF = /^(?!-)[\w./@^~-]+$/;
const REGULAR = /^100(?:644|755)$/;
const USAGE = `Usage: policy.mjs check <action-class> [--lane <lane>] [--repo <dir>]
       policy.mjs check [<action-class>] --commit <rev> [--base <ref>] [--repo <dir>]
       policy.mjs replay <records-dir>`;

class UsageError extends Error {}

/** The kit's defaults, as a policy whose rules name them. */
function defaults() {
  try {
    return { ...readPolicy(readFileSync(DEFAULTS, "utf8"), "kit defaults"), absent: true };
  } catch (error) {
    return { source: "kit defaults", refused: `the kit's defaults can't be read (${error.code ?? error.message})`, absent: true };
  }
}

/** The policy in a checkout's working tree. A link or any other non-file there is refused. */
function workingPolicy(repo) {
  const path = join(repo, FILE);
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return defaults();
    return { source: FILE, refused: `it can't be read (${error.code ?? error.message})` };
  }
  if (!stat.isFile()) return { source: FILE, refused: "it isn't a regular file" };
  return readPolicy(readFileSync(path, "utf8"), FILE);
}

const run = (repo, args) => git(args, { cwd: repo });
const commit = (repo, ref) => run(repo, ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`]).trim();

/** The policy committed at `sha`. */
function committedPolicy(repo, sha) {
  const [entry] = run(repo, ["ls-tree", "-z", "--full-tree", sha, "--", FILE]).split("\0");
  if (!entry) return defaults();
  const [, mode, blob] = /^(\d{6}) \w+ ([0-9a-f]+)\t/.exec(entry) ?? [];
  if (!REGULAR.test(mode ?? "")) return { source: `${FILE} at ${sha.slice(0, 7)}`, refused: "it isn't a regular file" };
  return readPolicy(run(repo, ["cat-file", "blob", blob]), FILE);
}

/** { path, originator } for each decision file the change adds: its one visible Originator line, or null. */
function addedRecords(repo, from, to) {
  const parts = run(repo, ["diff", "--raw", "-z", "--no-abbrev", "--no-renames", "--no-ext-diff", "--no-textconv", from, to, "--", "docs/decisions/"]).split("\0");
  const records = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [, mode, blob, status] = /^:\d{6} (\d{6}) [0-9a-f]+ ([0-9a-f]+) ([A-Z])$/.exec(parts[i]) ?? [];
    const path = parts[i + 1];
    if (!["A", "T"].includes(status) || !/^docs\/decisions\/[^/]+\.md$/.test(path)) continue;
    const lines = REGULAR.test(mode) ? [...shown(run(repo, ["cat-file", "blob", blob])).matchAll(/^- \*\*Originator:\*\*[ \t]*(.*)$/gm)] : [];
    records.push({ path, originator: lines.length === 1 ? lines[0][1].trim() : null });
  }
  return records;
}

const where = (w) => `${w.name}${w.lane ? ` (lane ${w.lane})` : ""} ("${w.from}" to "${w.to}")`;

/** Checks the change; prints its verdict. Returns the exit code. */
function checkChange(repo, from, to) {
  const after = committedPolicy(repo, to);
  const found = widened(committedPolicy(repo, from), after, personOnly);
  const span = `${from.slice(0, 7)}..${to.slice(0, 7)}`;
  if (after.refused) {
    // Every class reads as owner under a refused policy, so nothing looks widened: the change still fails closed.
    console.error(`Refused: ${span} leaves a policy that can't be read (${after.source}: ${after.refused}).`);
    return 1;
  }
  if (!found.length) {
    console.log(`No class widened in ${span}.`);
    return 0;
  }
  const classes = found.map(where).join(", ");
  const records = addedRecords(repo, from, to);
  const agent = records.filter((r) => r.originator === null || !personOnly(r.originator));
  if (records.length && !agent.length) {
    console.log(`Widening allowed in ${span}: ${classes}, by person-originated decision records ${records.map((r) => r.path).join(", ")}.`);
    return 0;
  }
  const why = records.length
    ? agent.map((r) => `${r.path} is not person-originated (originator: ${r.originator === null ? "not one visible line" : JSON.stringify(r.originator)})`).join("; ")
    : "the change adds no decision record";
  console.error(`Refused: ${span} widens authority for ${classes}, and ${why}. Only the person's decision record can widen authority (#2075).`);
  return 1;
}

function printDecision(policy, name, lane) {
  const { party, rules } = decide(policy, name, lane, personOnly);
  console.log(party);
  if (policy.absent) console.log(`Policy: ${ABSENT}.`);
  for (const r of rules) console.log(`- ${r.rule} · ${r.source}${r.decides ? " · decides" : ""}`);
  if (policy.refused) console.error(`Refused: ${policy.source}: ${policy.refused}. Every class reads as owner until it is fixed.`);
  return policy.refused ? 1 : 0;
}

/** Splits `args` into positionals and the named options; throws UsageError on anything else. */
function options(args, names) {
  const positional = [];
  const named = {};
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith("--")) positional.push(args[i]);
    else if (names.includes(args[i]) && i + 1 < args.length && !(args[i].slice(2) in named)) named[args[i].slice(2)] = args[++i];
    else throw new UsageError(`unknown or repeated option ${args[i]}`);
  }
  return { positional, named };
}

function nameOf(text, what) {
  if (HIDDEN.test(text)) throw new UsageError(`the ${what} holds a hidden or bidi character`);
  if (!NAME.test(text)) throw new UsageError(`the ${what} must be lower-case words joined by underscores`);
  return text;
}

function check(args) {
  const { positional, named } = options(args, ["--lane", "--repo", "--commit", "--base"]);
  if (positional.length > 1 || (!positional.length && !named.commit) || (named.base && !named.commit)) throw new UsageError("check takes one action class, or --commit");
  const name = positional[0] === undefined ? undefined : nameOf(positional[0], "action class");
  const lane = named.lane === undefined ? undefined : nameOf(named.lane, "lane");
  const repo = named.repo ?? ".";
  if (!named.commit) return printDecision(workingPolicy(repo), name, lane);
  for (const ref of [named.commit, named.base].filter(Boolean)) if (!SAFE_REF.test(ref)) throw new UsageError(`${ref} isn't a ref`);
  const to = commit(repo, named.commit);
  const from = named.base ? run(repo, ["merge-base", commit(repo, named.base), to]).trim() : commit(repo, `${to}^`);
  const decided = name === undefined ? 0 : printDecision(committedPolicy(repo, to), name, lane);
  return Math.max(decided, checkChange(repo, from, to));
}

// One canonical text per value: object keys sorted, so key order never makes two cases differ.
const canonical = (v) => (Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v !== null && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`
    : JSON.stringify(v));

function readCases(dir) {
  const cases = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    const data = JSON.parse(readFileSync(join(dir, file), "utf8"));
    for (const c of Array.isArray(data) ? data : [data]) {
      const plain = (s) => typeof s === "string" && s !== "" && !HIDDEN.test(s);
      if (!c || !plain(c.id) || !plain(c.decision) || !c.case || typeof c.case !== "object" || Array.isArray(c.case) || HIDDEN.test(file)) {
        throw new UsageError(`${file}: each case needs id, case (an object) and decision, with no hidden character`);
      }
      cases.push({ file, id: c.id, decision: c.decision, key: canonical(c.case) });
    }
  }
  return cases;
}

function replay(args) {
  if (args.length !== 1) throw new UsageError("replay takes one records folder");
  const cases = readCases(args[0]);
  const groups = Map.groupBy(cases, (c) => c.key);
  const split = [...groups.values()].filter((group) => new Set(group.map((c) => c.decision)).size > 1);
  if (!split.length) {
    console.log(`${cases.length} cases, no identical cases decided differently.`);
    return 0;
  }
  for (const group of split) console.log(`Identical cases decided differently:\n${group.map((c) => `- ${c.id} (${c.file}): ${JSON.stringify(c.decision)}`).join("\n")}`);
  return 1;
}

export function main(argv) {
  const [command, ...args] = argv;
  try {
    if (command === "check") return check(args);
    if (command === "replay") return replay(args);
    throw new UsageError(`unknown command ${command ?? "(none)"}`);
  } catch (error) {
    console.error(error instanceof UsageError ? `${error.message}\n${USAGE}` : `Couldn't finish: ${String(error.stderr || error.message).trim()}`);
    return 2;
  }
}

/** True when node started this file, also through a symlink (#439). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
