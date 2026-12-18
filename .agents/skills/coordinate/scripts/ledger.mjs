#!/usr/bin/env node
// The launch ledger (#1419): a row for every job launched, closed only once the proof that it ran is seen. It makes no
// API calls: it reads the sweep's cached lists (--github, as orphans.mjs does) and local git, so fetch first.
//   node ledger.mjs add job="<one line>" kind=builder|session|remote|agent|owner-ask where=visible|detached
//       proof=<proof> check_by=<UTC time> [alive=<proof>] [alive_by=<UTC time>] [id=<#1423 ID>] [every=<hours>]
//       [or=<proof>] [launched=<UTC time>] [mode=<mode>]       appends the row and prints its ID
//   node ledger.mjs check --github <issues.json> [--github <prs.json>] [--json]
//       one line per open row that is stuck-start, overdue or standing-missed; exit 1 when there is one
//   node ledger.mjs close <id> [--github <file>]...             only when the proof is seen now
//   node ledger.mjs list [--json]                               every open row, and each line it can't read (#1620)
//   node ledger.mjs withdraw <id> --words "<owner's words>"     a row the owner called off
//   node ledger.mjs end <id> --why "<one line>"                 a loop's row, when the loop stopped on purpose
// every=<hours> makes a row stand: an owner-ask, or a loop's agent, session or remote row (#1662), whose newest proof
// must be fresher than that. or=<proof> is a second proof, only with every=: the newer of the two counts. A receipt
// proves a start, once, so on a loop's row it goes in alive=, never in proof= or or=.
// Proofs, each only for evidence newer than the launch: pr:<branch> · commit:<branch> · merge:<n> · file:<path> ·
// comment:<issue>:<headline> · receipt:<handoff ID>. pr: counts a pull request opened after the launch, open or merged
// (decision 1535-1), so the --github list needs merged ones too: gh pr list --state all.
// Rows are appended to <project>.ledger.jsonl in the board's folder (`board.mjs path`). Every command takes
// --project <name>. Exit 2: a usage error or a refusal to write. ONRAILS_NOW sets the clock, for tests.
// mode= is the permission mode a Claude Code session started in (#2363): what `session-mode.mjs mode` printed, so the
// audit shows which sessions ran in auto.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { checkoutTrust, trustedAuthor, trustedText } from "../../ask/scripts/github-records.mjs";
import { match, mint, parse, read } from "../../ask/scripts/request-id.mjs";
import { HANDOFF, RECEIPT, comments, headed, madeAt, readLists, utc } from "./orphans.mjs";
import { MODES } from "./session-mode.mjs";

const KINDS = ["builder", "session", "remote", "agent", "owner-ask"];
const WHERE = ["visible", "detached"];
const FIELDS = ["id", "job", "kind", "launched", "where", "alive", "alive_by", "proof", "check_by", "every", "or", "mode"];
// The kinds whose row may stand with every=, and the loop kinds among them, where a receipt is no standing proof.
const STANDING = ["owner-ask", "agent", "session", "remote"];
const LOOPS = ["agent", "session", "remote"];
const ONCE = "a receipt proves a start, once, so it goes in alive=";
const ALIVE_AFTER = 5 * 60e3;
const HOUR = 3600e3;
const ISO = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

/** An error the person can act on: printed as it is, with exit 2 unless it says otherwise. */
const refuse = (message, code = 2) => Object.assign(new Error(message), { exit: code });

function git(args, cwd) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return ""; // no such ref or path: there is no evidence
  }
}

/** The newest of these times that is after `since`, or null. */
const newest = (times, since) => times.filter((t) => t > since).reduce((a, b) => Math.max(a ?? b, b), null);
/** Commit times in ms from `git log --format=%ct`. */
const commitTimes = (out) => out.split("\n").filter(Boolean).map((s) => Number(s) * 1000);

/** `<kind>:<value>` as { type, ... }, or a refusal: a proof nothing could ever match must not enter the ledger. */
function parseProof(text) {
  if (/[\r\n]/.test(text)) throw refuse("a proof is one line");
  const [, type, value] = String(text).match(/^(pr|commit|merge|file|comment|receipt):(.+)$/) ?? [];
  if (type === "pr" || type === "file") return { type, value };
  // The characters git check-ref-format forbids are all outside this list; `..` would turn the name into a range.
  if (type === "commit" && /^[\p{L}\p{N}_][\p{L}\p{N}_./-]*$/u.test(value) && !value.includes("..")) return { type, value };
  if (type === "merge" && /^[1-9]\d*$/.test(value)) return { type, value };
  if (type === "receipt" && read(value)?.kind === "handoff") return { type, ...read(value) };
  const [, issue, headline] = (type === "comment" && value.match(/^([1-9]\d*):(.*\S.*)$/)) || [];
  if (headline?.trimStart().startsWith("Got it")) throw refuse(`a receipt is proof only by its ID: use receipt:<handoff ID>, not ${text}`);
  if (headline) return { type, issue: Number(issue), headline: headline.trim() };
  throw refuse(`not a proof: ${text} (pr:<branch>, commit:<branch>, merge:<n>, file:<path>, comment:<issue>:<headline> or receipt:<handoff ID>)`);
}

/** When a receipt answered the handoff, by #1423's rule: the latest record with that ID, its recipient, after it. */
function receiptTimes(proof, { issues, trust }) {
  const times = [];
  for (const issue of issues) {
    const replies = comments(issue, trust);
    const records = [issue, ...replies].filter((r) => trustedText(r, trust) && headed(r, HANDOFF))
      .map((r) => ({ ...parse(r.body), at: madeAt(r) })).filter((r) => r.id === proof.id);
    if (!records.length) continue;
    const rev = Math.max(proof.rev, ...records.map((r) => r.rev));
    // `check_by` is the ledger's time limit, so a receipt late for the handoff still proves the job started.
    const current = records.filter((r) => r.rev === rev).map((r) => ({ ...r, due: Infinity }));
    for (const reply of replies.filter((c) => headed(c, RECEIPT))) {
      const receipt = { ...parse(reply.body), at: madeAt(reply) };
      if (receipt.id === proof.id && current.some((record) => match(record, receipt) === null)) times.push(receipt.at);
    }
  }
  return times;
}

/** Every time the proof's evidence was made, newer or not. */
const EVIDENCE = {
  // As in orphans.mjs, a fork's branch can carry any name, so only this repo's trusted pull requests count.
  // Merged counts as open does, by when it was opened: a merge after the launch can't make older work this job's.
  pr: ({ value }, { prs, trust }) => prs
    .filter((p) => p.headRefName === value && !p.isCrossRepository && trustedAuthor(p, trust))
    .filter((p) => p.mergedAt || ["open", "merged"].includes(String(p.state ?? "open").toLowerCase()))
    .map(madeAt),
  // A branch just cut from main holds main's new commits too: they are not this job's.
  commit: ({ value }, { root }) => commitTimes(git(["log", "--format=%ct", "--end-of-options", `refs/remotes/origin/${value}`,
    ...(value === "main" ? [] : ["^refs/remotes/origin/main"]), "--"], root)),
  merge: ({ value }, { root }) => {
    const named = new RegExp(`#${value}(?!\\w)`);
    const lines = git(["log", "--format=%ct %s", "refs/remotes/origin/main", "--"], root).split("\n");
    return lines.filter((l) => named.test(l)).map((l) => Number(l.split(" ")[0]) * 1000);
  },
  file: ({ value }, { root }) => git(["cat-file", "-t", `refs/remotes/origin/main:${value}`], root) !== "blob" ? []
    : commitTimes(git(["--literal-pathspecs", "log", "--first-parent", "-1", "--format=%ct", "refs/remotes/origin/main", "--", value], root)),
  comment: ({ issue, headline }, { issues, trust }) => issues.filter((i) => i.number === issue)
    .flatMap((i) => comments(i, trust)).filter((c) => String(c.body || "").trimStart().startsWith(headline)).map(madeAt),
  receipt: receiptTimes,
};

/** When the proof was last seen after the row's launch, or null. */
function seen(spec, row, world) {
  const proof = parseProof(spec);
  return newest(EVIDENCE[proof.type](proof, world), Date.parse(row.launched));
}

/** Why an open row needs action now, as { status, detail }, or null while it is inside its times. */
function judge(row, world, now) {
  // A second proof counts as the first does: the row's newest proof is the newer of the two.
  const proofAt = newest([row.proof, row.or].filter(Boolean).map((spec) => seen(spec, row, world)).filter((t) => t !== null), -Infinity);
  if (row.every) {
    const last = proofAt ?? Date.parse(row.launched);
    const proofs = row.or ? `${row.proof} or ${row.or}` : row.proof;
    if (now - last > row.every * HOUR) return { status: "standing-missed", detail: `no proof ${proofs} in ${row.every} h, since ${utc(last)}` };
  }
  if (proofAt !== null) return null; // the job ran, so it also started
  const due = Date.parse(row.check_by);
  if (now > due) return { status: "overdue", detail: `no proof ${row.proof} by ${utc(due)}` };
  const alive = Date.parse(row.alive_by);
  if (now <= alive || (row.alive && seen(row.alive, row, world) !== null)) return null;
  return { status: "stuck-start", detail: `no alive proof ${row.alive ?? row.proof} by ${utc(alive)}` };
}

/** The board's folder and project name, from `board.mjs path`, as this project's ledger file. */
function ledgerFile(project) {
  const board = fileURLToPath(new URL("./board.mjs", import.meta.url));
  const args = [board, "path", ...(project ? ["--project", project] : [])];
  const { events } = JSON.parse(execFileSync(process.execPath, args, { encoding: "utf8" }));
  return resolve(dirname(events), `${basename(events, ".events.jsonl")}.ledger.jsonl`);
}

/** The real path of a file that may not exist yet: its deepest existing folder, resolved, plus the rest.
 * A copy of board.mjs's own check, kept here until #1494 shares it (board.mjs is changing under #1438). */
function realTarget(file) {
  let dir = file, rest = "";
  while (!existsSync(dir) && dirname(dir) !== dir) { rest = join(basename(dir), rest); dir = dirname(dir); }
  return join(realpathSync(dir), rest);
}

/** Appends one entry. Like board.mjs, never inside the checkout, and never through a link. */
function append({ file, checkout }, entry) {
  if (checkout) {
    const rel = relative(realpathSync(checkout), realTarget(file));
    if (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) throw refuse("the destination is inside the checkout");
  }
  const there = lstatSync(file, { throwIfNoEntry: false });
  if (there && !there.isFile()) throw refuse("a link or folder is where the ledger goes");
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(entry)}\n`); // one small append per entry: safe across threads
}

/** True when check can judge a stored row. False, or a refused proof, makes its line damaged. */
function judgeable({ job, proof, alive, launched, alive_by, check_by, every, or }) {
  if (typeof job !== "string" || ![launched, alive_by, check_by].every((t) => Number.isFinite(Date.parse(t)))) return false;
  if (every !== undefined && !(Number.isFinite(every) && every > 0)) return false;
  if (or !== undefined && (every === undefined || parseProof(or).type === "receipt")) return false;
  return Boolean(parseProof(proof) && (!alive || parseProof(alive)));
}

/** The open rows by ID, and the numbers of the lines that can't be read. */
function replay(file) {
  const open = new Map(), damaged = [];
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
  lines.forEach((line, i) => {
    if (!line) return;
    try {
      const { op, ...entry } = JSON.parse(line);
      if (!read(entry.id)) damaged.push(i + 1);
      else if (op === "add" && judgeable(entry)) open.set(entry.id, entry);
      else if (op === "close" || op === "withdraw" || op === "end") open.delete(entry.id);
      else damaged.push(i + 1);
    } catch {
      damaged.push(i + 1); // reported by check: a job must never drop out of sight
    }
  });
  return { open, damaged };
}

/** The open row an ID names, with or without its revision. */
function find(open, id) {
  const row = open.get(id) ?? [...open.values()].find((r) => read(r.id).id === id);
  if (!row) throw refuse(`no open row ${id ?? "(no ID given)"}`);
  return row;
}

function isoTime(name, text) {
  const iso = String(text).replace(/\s*(UTC|GMT)$/i, "Z");
  const at = ISO.test(iso) ? Date.parse(iso) : NaN;
  if (Number.isNaN(at)) throw refuse(`${name} needs a time with its zone, such as 2026-11-27T12:00Z, not ${text}`);
  // Date.parse rolls 30 February into March: the date and hour must come back as written.
  const wall = iso.slice(0, 16).replace(" ", "T");
  if (new Date(`${wall}Z`).toISOString().slice(0, 16) !== wall) throw refuse(`${name} is a time that doesn't exist: ${text}`);
  return new Date(at).toISOString();
}

/** parseProof, with the field it came from named in a refusal. */
function fieldProof(name, text) {
  try {
    return parseProof(text);
  } catch (e) {
    throw refuse(`${name}: ${e.message}`);
  }
}

/** The row `add`'s field=value arguments describe, or a refusal that names what is wrong. */
function newRow(pairs, now) {
  const given = {};
  for (const pair of pairs) {
    const [, key, value] = pair.match(/^(\w+)=(.*)$/s) ?? [];
    if (!FIELDS.includes(key)) throw refuse(`unknown field: ${pair} (use ${FIELDS.join(", ")})`);
    given[key] = value.trim();
  }
  for (const key of ["job", "kind", "where", "proof", "check_by"]) if (!given[key]) throw refuse(`a row needs ${key}=`);
  if (/[\r\n]/.test(given.job)) throw refuse("job is one line");
  if (!KINDS.includes(given.kind)) throw refuse(`kind is one of ${KINDS.join(", ")}`);
  if (!WHERE.includes(given.where)) throw refuse(`where is one of ${WHERE.join(", ")}`);
  if (given.mode !== undefined && ![...MODES, "own"].includes(given.mode)) throw refuse(`mode is one of ${[...MODES, "own"].join(", ")}`);
  const hours = Number(given.every);
  if (given.every !== undefined && (!STANDING.includes(given.kind) || !(Number.isFinite(hours) && hours > 0))) {
    throw refuse("every= is a number of hours, on an owner-ask, agent, session or remote row");
  }
  if (given.or !== undefined && given.every === undefined) throw refuse("or= is a second proof for a row that stands: it needs every=");
  const [proof, alive, or] = ["proof", "alive", "or"].map((key) => given[key] && fieldProof(key, given[key]));
  if (or?.type === "receipt") throw refuse(`or=: ${ONCE}`);
  if (proof.type === "receipt" && given.every !== undefined && LOOPS.includes(given.kind)) throw refuse(`proof=: ${ONCE}`);
  const proofs = [proof, alive].filter(Boolean);
  // The launch's own #1423 ID is the row's ID: named, or carried by a receipt proof.
  const receipt = proofs.find((p) => p.type === "receipt");
  const id = given.id ?? receipt?.ref ?? mint(given.kind === "owner-ask" ? "ask" : "handoff");
  if (!read(id)) throw refuse(`id is a #1423 ask or handoff ID, such as handoff-…@r1, not ${id}`);
  if (receipt && read(id).id !== receipt.id) throw refuse(`the receipt: proof names another ID than the row's, ${id}`);
  const launched = given.launched ? isoTime("launched", given.launched) : new Date(now).toISOString();
  if (Date.parse(launched) > now) throw refuse("launched is in the future");
  const aliveBy = given.alive_by ? isoTime("alive_by", given.alive_by) : new Date(Date.parse(launched) + ALIVE_AFTER).toISOString();
  const checkBy = isoTime("check_by", given.check_by);
  for (const [name, due] of [["check_by", checkBy], ["alive_by", aliveBy]]) {
    if (Date.parse(due) < Date.parse(launched)) throw refuse(`${name} is before the launch, ${utc(Date.parse(launched))}`);
  }
  return { ...given, id, launched, alive_by: aliveBy, check_by: checkBy, ...(given.every && { every: hours }) };
}

function add(at, pairs, now) {
  const row = newRow(pairs, now);
  const twin = [...replay(at.file).open.keys()].find((id) => read(id).id === read(row.id).id);
  if (twin) throw refuse(`${twin} is already open`);
  append(at, { op: "add", ...row });
  console.log(row.id);
  return 0;
}

/** What the proofs are checked against: the --github lists, the checkout and who is trusted there. */
const world = (files, root) => ({ ...readLists(files), root, trust: checkoutTrust(root) });

function check(at, files, json, now) {
  if (!files.length) throw refuse("check needs --github <issues.json> [--github <prs.json>]");
  const { open, damaged } = replay(at.file);
  const seenIn = world(files, at.root);
  const found = [...open.values()].flatMap((row) => {
    const why = judge(row, seenIn, now);
    return why ? [{ id: row.id, job: row.job, ...why }] : [];
  });
  found.push(...damaged.map((n) => ({ status: "damaged", id: `ledger line ${n}`, job: at.file, detail: "can't be read" })));
  if (json) console.log(JSON.stringify(found));
  else for (const f of found) console.log(`${f.status} · ${f.id} · ${f.job} · ${f.detail}`);
  return found.length ? 1 : 0;
}

/** Every open row, with its kind, check-by and alive-by times, so nobody replays the log by hand (#1620). A line it
 * can't read is listed too, as check lists it: a job must never drop out of sight. */
function list(at, json) {
  const { open, damaged } = replay(at.file);
  const rows = [...open.values()].map(({ id, job, kind, where, launched, check_by, alive_by, every, or, mode }) => ({
    id, job, kind, where, launched, check_by, alive_by, ...(every !== undefined && { every }), ...(or !== undefined && { or }),
    ...(mode !== undefined && { mode }),
  }));
  const unread = damaged.map((n) => ({ status: "damaged", id: `ledger line ${n}`, job: at.file }));
  if (json) console.log(JSON.stringify([...rows, ...unread]));
  else {
    for (const r of rows) {
      const times = `check by ${utc(Date.parse(r.check_by))} · alive by ${utc(Date.parse(r.alive_by))}`;
      console.log(`${r.id} · ${r.kind} · ${r.job} · ${times}${r.every ? ` · every ${r.every} h` : ""}${r.or ? ` · or ${r.or}` : ""}${r.mode ? ` · mode ${r.mode}` : ""}`);
    }
    for (const u of unread) console.log(`damaged · ${u.id} · ${u.job} · can't be read`);
  }
  return 0;
}

function close(at, id, files, now) {
  const row = find(replay(at.file).open, id);
  if (row.every) {
    const how = row.kind === "owner-ask" ? "withdraw it when the owner calls it off" : 'end it with --why "<reason>" when the loop stops on purpose';
    throw refuse(`${row.id} stands every ${row.every} h and never closes on proof: ${how}`, 1);
  }
  if (seen(row.proof, row, world(files, at.root)) === null) throw refuse(`not closed: no proof ${row.proof} newer than ${utc(Date.parse(row.launched))} is seen`, 1);
  append(at, { op: "close", id: row.id, at: new Date(now).toISOString() });
  console.log(`closed ${row.id}`);
  return 0;
}

function withdraw(at, id, words, now) {
  if (!words?.trim()) throw refuse('withdraw needs --words "<the owner\'s words>"');
  const row = find(replay(at.file).open, id);
  append(at, { op: "withdraw", id: row.id, at: new Date(now).toISOString(), words });
  console.log(`withdrawn ${row.id}`);
  return 0;
}

/** Ends a loop's standing row: the loop stopped on purpose, with no work left or by the person's stop (#1662). */
function end(at, id, why, now) {
  if (!why?.trim() || /[\r\n]/.test(why)) throw refuse('end needs --why "<one line>": why the loop stopped');
  const row = find(replay(at.file).open, id);
  if (row.kind === "owner-ask") throw refuse(`${row.id} is an owner-ask row: only withdraw, with the owner's words, ends it`);
  if (!row.every) throw refuse(`${row.id} doesn't stand: it closes on its proof, with close`);
  append(at, { op: "end", id: row.id, at: new Date(now).toISOString(), why: why.trim() });
  console.log(`ended ${row.id}`);
  return 0;
}

/** The command, its plain arguments and its flags. */
function parseArgs(argv) {
  const out = { rest: [], github: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--github") out.github.push(argv[++i]);
    else if (argv[i] === "--project" || argv[i] === "--words" || argv[i] === "--why") out[argv[i].slice(2)] = argv[++i];
    else if (argv[i] === "--json") out.json = true;
    else if (out.command) out.rest.push(argv[i]);
    else out.command = argv[i];
  }
  out.github = out.github.filter(Boolean);
  return out;
}

function main(argv) {
  const { command, rest, github, project, words, why, json } = parseArgs(argv);
  if (!["add", "check", "list", "close", "withdraw", "end"].includes(command)) {
    console.log("Usage: ledger.mjs add <field>=<value>... [every=<hours> [or=<proof>]] | check --github <file>... [--json] | list [--json] | close <id> [--github <file>]... | withdraw <id> --words \"...\" | end <id> --why \"...\"");
    return 2;
  }
  const now = process.env.ONRAILS_NOW ? Date.parse(process.env.ONRAILS_NOW) : Date.now();
  // The checkout as board.mjs finds it.
  const start = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const checkout = git(["rev-parse", "--show-toplevel"], start);
  const at = { file: ledgerFile(project), checkout, root: checkout || start };
  if (command === "add") return add(at, rest, now);
  if (command === "check") return check(at, github, json, now);
  if (command === "list") return list(at, json);
  if (command === "close") return close(at, rest[0], github, now);
  if (command === "end") return end(at, rest[0], why, now);
  return withdraw(at, rest[0], words, now);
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
    console.error(`ledger: ${e.message}`);
    process.exitCode = e.exit ?? 2;
  }
}
