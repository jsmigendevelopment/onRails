#!/usr/bin/env node
// Operation keys (#2321): one stable key per launch, written before the launch call, so a replacement coordinator that
// can't see a worker looks up the original attempt instead of launching a second copy. It makes no API calls: the
// coordinator reads the destination back itself (sessions tagged with the key, its worktrees) and passes that answer in.
//   node launch-op.mjs open --issue <n> --head <sha> --generation <n> --role <role> --row <ledger ID>
//       --dest <where it runs> --account <whose account>       records the key, prints it; exit 1 when already open
//   node launch-op.mjs note <key> --outcome sent|refused --why "<one line>"   what the launch call answered
//   node launch-op.mjs lookup <key> --readback <file> --ledger <file> [--head <current head sha>]
//       prints relaunch, running, hold, superseded or done, and why. Only exit 0 (relaunch) allows a launch, once.
//       A moved head or generation supersedes the key only once the original launch is settled; until then it holds.
//   node launch-op.mjs list [--json]                          every open key
//   node launch-op.mjs close <key> --why "<one line>"
// The readback file: {dest, account, scope: "all"|"children", complete, status: "ok"|"pending"|"timeout"|"error",
// at: <UTC time it was read>, items: [{key}]}. --ledger is `ledger.mjs list --json` saved to a file. Keys live in
// <project>.launch-keys.jsonl beside the ledger. Every command takes --project <name>. Exit 2: a usage error or a
// refusal to write. ONRAILS_NOW sets the clock, for tests.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { append, ledgerFile } from "./ledger.mjs";

// A session queue can still say "pending" seconds after a launch and start the job later, so an empty answer read
// sooner than this after the key was opened proves nothing.
const SETTLE = 10 * 60e3;
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const ROLE = /^[a-z][a-z0-9-]{0,30}$/;
const LINE = /^[^\r\n]*\S[^\r\n]*$/;
const OUTCOMES = ["sent", "refused"];

/** An error the person can act on: printed as it is, with exit 2 unless it says otherwise. */
const refuse = (message, code = 2) => Object.assign(new Error(message), { exit: code });
const count = (name, value) => {
  if (!/^[1-9]\d*$/.test(String(value))) throw refuse(`--${name} is a whole number from 1, not ${value}`);
  return Number(value);
};

/** The key for one launch: the same issue, head, generation and role always give the same key. */
export function operationKey({ issue, head, generation, role }) {
  if (!SHA.test(String(head))) throw refuse(`--head is a full commit SHA, not ${head}`);
  if (!ROLE.test(String(role))) throw refuse(`--role is a lower-case word such as builder or reviewer, not ${role}`);
  return `op-${count("issue", issue)}-${String(head).slice(0, 12)}-g${count("generation", generation)}-${role}`;
}

/** Open keys by key. A key, or a second key for the same issue and role, that is already open is not opened again. */
function replay(file, ticket = "") {
  const open = new Map();
  let accepted = false;
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
  lines.forEach((line, i) => {
    if (!line) return;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      throw refuse(`damaged launch-key line ${i + 1}`); // never decide a launch from a partial history
    }
    const { op, key, write } = entry;
    let took = false;
    if (op === "open") {
      took = !open.has(key) && ![...open.values()].some((k) => k.issue === entry.issue && k.role === entry.role);
      if (took) open.set(key, { ...entry, op: undefined, write: undefined });
    } else if (op === "note") {
      took = open.has(key);
      if (took) open.get(key).outcome = { status: entry.outcome, why: entry.why, at: entry.at };
    } else if (op === "close") took = open.delete(key);
    if (took && write === ticket) accepted = true;
  });
  return { open, accepted };
}

/** Concurrent coordinators can append the same step. Only the first one to land takes effect. */
function record(at, entry) {
  const write = randomUUID();
  append(at, { ...entry, write });
  return replay(at.file, write).accepted;
}

const conclusive = (rb, key) => {
  if (rb.status !== "ok") return `the destination answered ${rb.status ?? "nothing"}`;
  if (rb.complete !== true) return "the readback is incomplete (pages left unread)";
  if (rb.account !== key.account) return `read from account ${rb.account}, launched on ${key.account}`;
  if (rb.dest !== key.dest) return `read from ${rb.dest}, launched on ${key.dest}`;
  if (rb.scope !== "all") return `read only ${rb.scope ?? "part"} of ${key.dest}, which can miss another coordinator's launch`;
  const read = Date.parse(rb.at);
  if (!Number.isFinite(read)) return "the readback has no time";
  if (read - Date.parse(key.opened) < SETTLE) return "read too soon after the launch: a queued job can still start";
  return null;
};

/**
 * What to do with an open key, as { decision, why }: the ledger first, then the destination's own answer. Anything
 * short of a definite not-started holds, so the next sweep looks again.
 *
 * A new head or a later ledger generation doesn't settle the original launch by itself (#3618): a start whose reply
 * was lost may still be running. The key closes as superseded only on the same evidence a relaunch needs (a recorded
 * refusal, or a full, settled readback with no match); until then it holds, and keeps the issue and role closed.
 */
export function decide(key, readback, ledgerRows, head) {
  const row = ledgerRows.find((r) => r.id === key.row);
  if (!row) return { decision: "done", why: `ledger row ${key.row} is closed` };
  const moved = [
    head && head !== key.head ? `the head moved to ${head.slice(0, 12)}` : "",
    (row.attempt?.generation ?? 0) > key.generation ? `the ledger row is at generation ${row.attempt.generation}` : "",
  ].filter(Boolean).join(" and ");
  // Only the original account's listing of the original destination can show the original worker.
  const home = readback.account === key.account && readback.dest === key.dest;
  if (home && (readback.items ?? []).some((item) => item?.key === key.key)) return { decision: "running", why: `${key.dest} shows ${key.key}` };
  const settled = (why) => (moved ? { decision: "superseded", why: `${moved}, and ${why}: a new key covers it` } : { decision: "relaunch", why });
  if (key.outcome?.status === "refused") return settled(`the launch was refused: ${key.outcome.why}`);
  const doubt = conclusive(readback, key);
  if (doubt) return { decision: "hold", why: `${moved ? `${moved}, but ` : ""}${doubt}; look again next sweep` };
  return settled(`${key.dest} holds no ${key.key}, read in full on ${key.account}`);
}

const readJson = (name, file) => {
  if (!file) throw refuse(`lookup needs --${name} <file>`);
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw refuse(`--${name} ${file}: ${e.message}`);
  }
};

function find(at, key) {
  const found = replay(at.file).open.get(key);
  if (!found) throw refuse(`no open key ${key ?? "(no key given)"}`);
  return found;
}

function open(at, flags, now) {
  for (const name of ["row", "dest", "account"]) if (!LINE.test(flags[name] ?? "")) throw refuse(`open needs --${name}`);
  const key = operationKey(flags);
  const entry = { op: "open", key, issue: Number(flags.issue), head: flags.head, generation: Number(flags.generation),
    role: flags.role, row: flags.row, dest: flags.dest, account: flags.account, opened: new Date(now).toISOString() };
  if (!record(at, entry)) throw refuse(`${key} is already open, or another ${flags.role} key for #${flags.issue} is: run lookup instead`, 1);
  console.log(key);
  return 0;
}

function note(at, key, { outcome, why }, now) {
  if (!OUTCOMES.includes(outcome)) throw refuse(`--outcome is one of ${OUTCOMES.join(", ")}`);
  if (!LINE.test(why ?? "")) throw refuse('note needs --why "<one line>"');
  find(at, key);
  if (!record(at, { op: "note", key, outcome, why: why.trim(), at: new Date(now).toISOString() })) throw refuse(`${key} closed meanwhile`);
  console.log(`noted ${key} ${outcome}`);
  return 0;
}

function lookup(at, key, flags, now) {
  const rows = readJson("ledger", flags.ledger);
  if (!Array.isArray(rows)) throw refuse("--ledger is the array `ledger.mjs list --json` prints");
  const { decision, why } = decide(find(at, key), readJson("readback", flags.readback), rows, flags.head);
  // A decision that ends the key closes it first, so two coordinators can't both act on it.
  if (["relaunch", "superseded", "done"].includes(decision)
      && !record(at, { op: "close", key, why: `${decision}: ${why}`, at: new Date(now).toISOString() })) {
    console.log(`hold · another coordinator decided ${key} first`);
    return 1;
  }
  console.log(`${decision} · ${key} · ${why}`);
  return decision === "relaunch" ? 0 : 1;
}

function list(at, json) {
  const keys = [...replay(at.file).open.values()];
  if (json) console.log(JSON.stringify(keys));
  else for (const k of keys) console.log(`${k.key} · ${k.dest} · ${k.account} · opened ${k.opened}${k.outcome ? ` · ${k.outcome.status}` : ""}`);
  return 0;
}

function close(at, key, why, now) {
  if (!LINE.test(why ?? "")) throw refuse('close needs --why "<one line>"');
  find(at, key);
  if (!record(at, { op: "close", key, why: why.trim(), at: new Date(now).toISOString() })) throw refuse(`${key} closed meanwhile`, 1);
  console.log(`closed ${key}`);
  return 0;
}

const VALUED = ["project", "issue", "head", "generation", "role", "row", "dest", "account", "outcome", "why", "readback", "ledger"];

function parseArgs(argv) {
  const out = { rest: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].startsWith("--") ? argv[i].slice(2) : null;
    if (name && VALUED.includes(name)) out.flags[name] = argv[++i];
    else if (name === "json") out.json = true;
    else if (name) throw refuse(`unknown flag ${argv[i]}`);
    else if (out.command) out.rest.push(argv[i]);
    else out.command = argv[i];
  }
  return out;
}

function main(argv) {
  const { command, rest, flags, json } = parseArgs(argv);
  const now = process.env.ONRAILS_NOW ? Date.parse(process.env.ONRAILS_NOW) : Date.now();
  if (!["open", "note", "lookup", "list", "close"].includes(command)) {
    console.log("Usage: launch-op.mjs open --issue <n> --head <sha> --generation <n> --role <role> --row <id> --dest <where> --account <who> | note <key> --outcome sent|refused --why ... | lookup <key> --readback <file> --ledger <file> [--head <sha>] | list [--json] | close <key> --why ...");
    return 2;
  }
  const start = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  let checkout = "";
  try {
    checkout = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: start, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    checkout = ""; // not in a checkout: nothing to keep the keys out of
  }
  const at = { file: ledgerFile(flags.project).replace(/\.ledger\.jsonl$/, ".launch-keys.jsonl"), checkout };
  if (command === "open") return open(at, flags, now);
  if (command === "note") return note(at, rest[0], flags, now);
  if (command === "lookup") return lookup(at, rest[0], flags, now);
  if (command === "list") return list(at, json);
  return close(at, rest[0], flags.why, now);
}

/** True when node started this file, also through a symlink (#506). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`launch-op: ${e.message}`);
    process.exitCode = e.exit ?? 2;
  }
}
