#!/usr/bin/env node
// #2068: look a question up in the research library before guessing or starting new research. It searches the
// library's catalogue (research/index.json, see research-catalogue.mjs) and the dossier text, or, in a cloud job with no
// library, the decision packet the dispatching side passed in. Every lookup writes a receipt; research starts only
// after one (`require`).
// Usage: node research-lookup.mjs "<question>" [--library <root>] [--packet <file>] [--project <owner/name>] [--task <id>] [--role <role>]
//                                  [--receipts <dir>] [--json] [--today <YYYY-MM-DD>]
//        node research-lookup.mjs packet "<question>" [--library <root>]   print a decision packet for a cloud job
//        node research-lookup.mjs require --task <id> [--receipts <dir>]   may new research start for this task?
// Exit codes (#2288): 0 hit · 1 not found in the library · 2 library unavailable or incomplete ·
// 3 possible related research, no confirmed match · 4 invalid arguments · 5 stale research, re-check due.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readCatalogue } from "./research-catalogue.mjs";
import { readLibrarySetting } from "./research-profile.mjs";

export const STATES = {
  hit: { code: 0, line: "hit" },
  miss: { code: 1, line: "not found in the library" },
  unavailable: { code: 2, line: "library unavailable or incomplete" },
  possible: { code: 3, line: "possible related research — no confirmed match" },
  stale: { code: 5, line: "stale research — re-check due" },
};
export const PACKET = "research-packet/1";
const USAGE = 'Usage: node research-lookup.mjs "<question>" [--library <root>] [--packet <file>] [--project <owner/name>] [--task <id>] [--role <role>] [--receipts <dir>] [--json] [--today <YYYY-MM-DD>] | packet "<question>" [--library <root>] | require --task <id> [--receipts <dir>]';
const HIT = 0.6;
const NEAR = 0.3;
const STOP = new Set("the and for with that this what which how should does when where who why are was were can could would our your its into from have has not but use using best way".split(" "));

/** The question's search words: lower case, no stop words, a plural -s or an -ing/-ed ending trimmed from longer words. */
export function words(text) {
  return [...new Set(String(text).toLowerCase().split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2 && !STOP.has(w))
    .map((w) => (w.length > 4 ? w.replace(/(?:ing|ed|s)$/, "") : w)))];
}

const share = (query, text) => {
  const have = new Set(words(text));
  return query.length ? query.filter((w) => have.has(w)).length / query.length : 0;
};
const stale = (entry, today) => /^(stale|superseded)/.test(entry.status ?? "") || (/^\d{4}-\d{2}-\d{2}$/.test(entry.recheck ?? "") && entry.recheck < today);

/** Whether an entry fits the project: it names none, or names this one (owner/name or name). No project given fits all. */
const applies = (entry, project) => {
  const apps = (entry.apps ?? []).filter(Boolean).map((a) => String(a).toLowerCase());
  if (!project || !apps.length) return true;
  const full = String(project).toLowerCase();
  return apps.includes(full) || apps.includes(full.split("/").pop());
};

/**
 * #3208: a confirmed match's tier. 0 a verified answer (current, not past re-check, applicable), 1 stale, 2 a lead
 * (draft, unknown or another project's), 3 not a confirmed match. Only tier 0 is a hit, so a lead never ends research.
 */
const tier = (m, today, project) => {
  if (m.fields < HIT) return 3;
  if (stale(m.entry, today)) return 1;
  return m.entry.status === "current" && applies(m.entry, project) ? 0 : 2;
};

/** Scores each entry: `fields` from its catalogue row, `body` from the dossier text when there is one. */
function score(entries, query, bodyOf, today, project) {
  return entries.map((entry) => {
    const fields = share(query, [entry.question, entry.decision, entry.slug?.replaceAll("-", " "), ...(entry.tags ?? []), entry.digest].join(" "));
    const body = bodyOf ? share(query, bodyOf(entry)) : 0;
    return { entry, fields, body };
  }).filter((m) => m.fields >= NEAR || m.body >= HIT)
    .sort((a, b) => tier(a, today, project) - tier(b, today, project) || b.fields - a.fields || b.body - a.body);
}

/** The state from scored matches. A packet can't prove absence, so its miss is an access gap, never "not found". */
function decide(matches, today, { packet, project }) {
  if (matches.length) return ["hit", "stale", "possible", "possible"][tier(matches[0], today, project)];
  return packet ? "unavailable" : "miss";
}

/**
 * One lookup: { state, code, line, why, revision, matches }. Give `library` (a library root) or `packet` (a parsed
 * decision packet). With neither, the state is unavailable: a cloud job has an access gap to report. `project`
 * (owner/name) makes a record that served only other projects a lead, not an answer.
 */
export function lookup({ question, library, packet, project, today = new Date().toISOString().slice(0, 10) }) {
  const query = words(question);
  const out = (state, rest) => ({ state, ...STATES[state], matches: [], revision: null, ...rest });
  if (!query.length) return out("unavailable", { why: "the question has no searchable words" });
  if (packet) {
    if (packet.schema !== PACKET || !Array.isArray(packet.entries)) return out("unavailable", { why: `the packet is not ${PACKET}` });
    const matches = score(packet.entries, query, null, today, project);
    const state = decide(matches, today, { packet: true, project });
    return out(state, { revision: packet.revision ?? null, matches, why: state === "unavailable" ? "access gap: the decision packet holds no match" : undefined });
  }
  if (!library) return out("unavailable", { why: "access gap: no library on this machine and no decision packet" });
  const read = readCatalogue(library);
  if (!read.catalogue) return out("unavailable", { why: read.why });
  let unreadable = false;
  const bodyOf = (entry) => {
    try {
      return readFileSync(join(read.dir, `${entry.slug}.md`), "utf8");
    } catch {
      unreadable = true; // A dossier that can't be read can't prove absence.
      return "";
    }
  };
  const matches = score(read.catalogue.entries, query, bodyOf, today, project);
  const state = decide(matches, today, { packet: false, project });
  if (state === "miss" && unreadable) return out("unavailable", { why: "a dossier could not be read", revision: read.catalogue.revision });
  return out(state, { revision: read.catalogue.revision, matches, dir: read.dir });
}

const queryHash = (question) => createHash("sha256").update(String(question).trim().toLowerCase()).digest("hex").slice(0, 16);
const safeTask = (task) => String(task).replace(/[^\w.-]+/g, "_").slice(0, 80) || "adhoc";
export const receiptsDir = (home = homedir()) => process.env.ONRAILS_RESEARCH_RECEIPTS || join(home, ".onrails", "research-receipts");

/** Appends the lookup's receipt: no question text, no slugs, only opaque references. Returns the receipt. */
export function writeReceipt(result, { question, task = "adhoc", role = "unknown", dir = receiptsDir(), at = new Date().toISOString() }) {
  const receipt = { at, task: String(task), role, query_hash: queryHash(question), catalogue_revision: result.revision,
    state: result.state, matches: result.matches.map((m) => m.entry.ref), chosen: result.state === "hit" ? result.matches[0].entry.ref : null };
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, `${safeTask(task)}.jsonl`), `${JSON.stringify(receipt)}\n`);
  return receipt;
}

/** Whether new research may start for a task: { ok, why }. It needs a receipt, and the last one must not be a hit. */
export function requireReceipt(task, dir = receiptsDir()) {
  const path = join(dir, `${safeTask(task)}.jsonl`);
  const last = existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").filter(Boolean).at(-1) : null;
  if (!last) return { ok: false, why: `research launch refused: no lookup receipt for ${task}. Run research-lookup.mjs first.` };
  const receipt = JSON.parse(last);
  if (receipt.state === "hit") return { ok: false, why: `research launch refused: the library already answers it (${receipt.chosen}).` };
  return { ok: true, why: `lookup receipt: ${receipt.state} at ${receipt.at}` };
}

/** A decision packet for a cloud job: the matching entries with opaque references only, never slugs or paths. */
export function buildPacket(result, task) {
  const entries = result.matches.map(({ entry }) => ({ ref: entry.ref, question: entry.question, decision: entry.decision,
    status: entry.status, recheck: entry.recheck, tags: entry.tags ?? [] }));
  return { schema: PACKET, task, revision: result.revision, entries };
}

function cite(m, { packet }) {
  const e = m.entry;
  return packet ? `${e.ref} (status ${e.status}, re-check ${e.recheck}): ${e.decision}`
    : `${e.slug} (status ${e.status}, re-check ${e.recheck}) research/${e.slug}.md · ref ${e.ref}`;
}

function parse(argv) {
  const opts = { positional: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = /^--(library|packet|project|task|role|receipts|today)$/.exec(argv[i]);
    if (argv[i] === "--json") opts.json = true;
    else if (flag && argv[i + 1] !== undefined) opts[flag[1]] = argv[(i += 1)];
    else if (argv[i].startsWith("--")) return null;
    else opts.positional.push(argv[i]);
  }
  const [first, second] = opts.positional;
  if (first === "require") return opts.task && opts.positional.length === 1 ? { ...opts, command: "require" } : null;
  if (first === "packet") return second && opts.positional.length === 2 ? { ...opts, command: "packet", question: second } : null;
  if (opts.today && !/^\d{4}-\d{2}-\d{2}$/.test(opts.today)) return null;
  return first && opts.positional.length === 1 ? { ...opts, command: "lookup", question: first } : null;
}

function main(argv) {
  const args = parse(argv);
  if (!args) return console.error(USAGE), 4;
  const dir = args.receipts ?? receiptsDir();
  if (args.command === "require") {
    const gate = requireReceipt(args.task, dir);
    console.log(gate.why);
    return gate.ok ? 0 : 1;
  }
  let packet;
  if (args.packet) {
    try {
      packet = JSON.parse(readFileSync(args.packet, "utf8"));
    } catch {
      packet = { schema: "unreadable" }; // Reported as unavailable below, like any packet of the wrong shape.
    }
  }
  const library = args.library ?? (packet ? undefined : readLibrarySetting().library_path || undefined);
  const result = lookup({ question: args.question, library, packet, project: args.project, today: args.today });
  if (args.command === "packet") return console.log(JSON.stringify(buildPacket(result, args.task ?? null), null, 2)), result.code;
  const receipt = writeReceipt(result, { question: args.question, task: args.task, role: args.role, dir });
  if (args.json) {
    console.log(JSON.stringify({ state: result.state, code: result.code, why: result.why ?? null, revision: result.revision,
      matches: result.matches.map((m) => ({ ...m.entry, fields: m.fields, body: m.body })), receipt }, null, 2));
  } else {
    console.log(result.why ? `${result.line}: ${result.why}` : result.line);
    for (const m of result.matches.slice(0, 5)) console.log(`  ${cite(m, { packet: Boolean(packet) })}`);
  }
  return result.code;
}

function isMainModule() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
