#!/usr/bin/env node
// The retro actions that are due (#2416), read from every dated retro in docs/retros: no network and no model.
// `/back` prints them on every return, a quiet one too. An empty list is one line, so a caller starts no model for it.
//   node retro-actions.mjs due [--dir <repo>] [--now <ISO time>] [--issues <issues.json>]
// Each line: ID, action, its original owner, due, disposition, and its issue state and check result kept apart.
// Fix follow-up (#3632): whether a linked action's fix worked, from facts that name its repository, issue and fixing commit.
//   node retro-actions.mjs record --evidence <facts.json> [--dir <repo>]     append new facts to the clone's private record
//   node retro-actions.mjs followup [--dir <repo>] [--now <ISO time>] [--issues <issues.json>] [--evidence <facts.json>]
// A fact: { id?, repo: "owner/repo", issue, commit, checked: "YYYY-MM-DD", result: pass | fail | no eligible case, evidence }.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ACTION_ID, isDue, originSlug, outcome, readList, refLabel, refState, retroActions } from "./retro-sources.mjs";

const USAGE = "usage: retro-actions.mjs due|followup [--dir <repo>] [--now <ISO time>] [--issues <issues.json>] [--evidence <facts.json>] | record --evidence <facts.json> [--dir <repo>]";

/** The due actions as lines; "no due retro actions" when there are none. */
export function dueLines({ dir, now, issues = [] }) {
  const today = new Date(now).toISOString().slice(0, 10);
  const states = new Map(issues.map((i) => [i.number, String(i.state ?? "").toLowerCase()]));
  const due = retroActions(dir, today).actions.filter((a) => isDue(a, today));
  if (!due.length) return ["no due retro actions"];
  return [`due retro actions: ${due.length}`, ...due.map((a) => `  ${a.id} ${a.action || a.finding} · owner ${a.owner} · due ${a.due || "next run"} · ${a.disposition || "act"} · ${outcome(a, states)} [${a.file}]`)];
}

// A recheck's own result, and the follow-up outcomes kept apart (#3632). Only verified, failed and recurring were
// rechecked on an eligible case, so only they count toward a success rate.
export const CHECKS = ["pass", "fail", "no eligible case"];
export const RESULTS = ["verified", "recurring", "failed", "no eligible case", "unknown"];
const RECHECKED = new Set(["verified", "recurring", "failed"]);
const REPO = /^[a-z0-9-]+\/[a-z0-9._-]+$/;
const SHA = /^[0-9a-f]{7,40}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const EVIDENCE = /^[\w./#:@+-]{1,200}$/; // a path, URL or record ID: no spaces, so no finding prose rides along

/**
 * One follow-up fact from untrusted input, keeping only its known fields in a fixed order, or null. A fact with no fixing
 * commit is no fact: a closed issue alone never shows a fix worked. Any other field (a finding, a lesson) is dropped.
 */
export function cleanFact(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const text = (v) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
  const fact = { id: text(raw.id), repo: text(raw.repo).toLowerCase(), issue: Number(raw.issue), commit: text(raw.commit).toLowerCase(),
    checked: text(raw.checked), result: text(raw.result).toLowerCase(), evidence: text(raw.evidence) };
  const ok = (!fact.id || ACTION_ID.test(fact.id)) && REPO.test(fact.repo) && Number.isSafeInteger(fact.issue) && fact.issue > 0
    && SHA.test(fact.commit) && DAY.test(fact.checked) && Number.isFinite(Date.parse(fact.checked)) && CHECKS.includes(fact.result)
    && EVIDENCE.test(fact.evidence);
  return ok ? fact : null;
}

const factKey = (f) => JSON.stringify(f);

/** The clone's private follow-up record, inside its git folder (never committed), or null outside a git checkout. */
export function followupFile(dir) {
  const out = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const gitDir = out.status === 0 ? out.stdout.trim() : "";
  return gitDir ? join(isAbsolute(gitDir) ? gitDir : resolve(dir, gitDir), "onrails", "retro-followup.jsonl") : null;
}

/** Every valid fact in the private record, each once, in the order appended. `skipped` counts lines that were not facts. */
export function readFacts(dir) {
  const file = followupFile(dir);
  const out = { facts: [], skipped: 0 };
  if (!file || !existsSync(file) || !lstatSync(file).isFile()) return out; // a link or a pipe is never opened
  const seen = new Set();
  for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    let fact;
    try { fact = cleanFact(JSON.parse(line)); } catch { fact = null; }
    if (!fact) { out.skipped += 1; continue; }
    if (!seen.has(factKey(fact))) { seen.add(factKey(fact)); out.facts.push(fact); }
  }
  return out;
}

/**
 * Appends supplied facts to the private record (#3632). Append only: an earlier fact is never changed, and a replayed one
 * is not added again. Stand-in for #2360's private writer, which takes this record over once it lands.
 */
export function recordFacts(dir, raws) {
  const file = followupFile(dir);
  if (!file) throw new Error("not a git checkout: follow-up facts are kept only in the clone's git folder");
  const have = new Set(readFacts(dir).facts.map(factKey));
  const counts = { added: 0, repeated: 0, skipped: 0 };
  const lines = [];
  for (const raw of raws) {
    const fact = cleanFact(raw);
    if (!fact) { counts.skipped += 1; continue; }
    if (have.has(factKey(fact))) { counts.repeated += 1; continue; }
    have.add(factKey(fact));
    lines.push(factKey(fact));
    counts.added += 1;
  }
  if (lines.length) {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${lines.join("\n")}\n`);
  }
  return counts;
}

/** The repository-qualified refs ("owner/repo#n") an action names. A bare local number needs `self`, the checkout's owner/repo. */
const qualified = (a, self) => a.refs.map((r) => (typeof r === "number" ? (self ? `${self}#${r}` : null) : r)).filter(Boolean);

/**
 * What the facts show for one action: they attach only when they name one of its issues by repository and number, and,
 * when they carry an ID, its ID. Oldest recheck first, so a later failure after a pass reads as recurring.
 */
export function followUp(a, facts, self) {
  const refs = new Set(qualified(a, self));
  const mine = facts.filter((f) => (!f.id || f.id === a.id) && refs.has(`${f.repo}#${f.issue}`)).sort((x, y) => x.checked.localeCompare(y.checked));
  const eligible = mine.filter((f) => f.result !== "no eligible case");
  const last = eligible.at(-1);
  const result = !mine.length ? "unknown" : !last ? "no eligible case" : last.result === "pass" ? "verified" : eligible.some((f) => f.result === "pass") ? "recurring" : "failed";
  return { result, facts: mine };
}

/** Every linked action with its follow-up result, and the success rate over the rechecked ones only. */
export function followups({ dir, now, issues = [], evidence = [] }) {
  const today = new Date(now).toISOString().slice(0, 10);
  const self = originSlug(dir);
  const states = new Map(issues.map((i) => [i.number, String(i.state ?? "").toLowerCase()]));
  const seen = new Set();
  const facts = [...readFacts(dir).facts, ...evidence.map(cleanFact).filter(Boolean)].filter((f) => !seen.has(factKey(f)) && seen.add(factKey(f)));
  const rows = retroActions(dir, today).actions.filter((a) => a.refs.length).map((a) => ({
    id: a.id, owner: a.owner, refs: a.refs.map(refLabel), issues: a.refs.map((r) => refState(r, states)), file: a.file, ...followUp(a, facts, self),
  }));
  const rechecked = rows.filter((r) => RECHECKED.has(r.result)).length;
  return { rows, rate: { verified: rows.filter((r) => r.result === "verified").length, rechecked } };
}

/** The follow-up view as lines, grouped by result. IDs, refs, commits, dates and evidence only: no finding or action prose. */
export function followupLines(opts) {
  const { rows, rate } = followups(opts);
  if (!rows.length) return ["no linked retro actions"];
  const out = [`retro follow-up: ${rows.length} linked · ${rate.rechecked ? `verified ${rate.verified} of ${rate.rechecked} rechecked` : "none rechecked yet, so no success rate"}`];
  for (const result of RESULTS) {
    const group = rows.filter((r) => r.result === result);
    if (!group.length) continue;
    out.push(`${result}: ${group.length}${result === "unknown" ? " (no fixing revision or recheck yet; issue closed is not verified)" : ""}`);
    for (const r of group) {
      const last = r.facts.at(-1);
      const proof = last ? ` · fix ${last.commit.slice(0, 12)} · checked ${last.checked} (${r.facts.length} recheck${r.facts.length === 1 ? "" : "s"}) · evidence ${last.evidence}` : "";
      out.push(`  ${r.id} ${r.refs.join(" ")} · owner ${r.owner} · issue ${r.issues.join("/")}${proof} [${r.file}]`);
    }
  }
  return out;
}

function parse(argv) {
  const cmd = argv.shift();
  if (!["due", "followup", "record"].includes(cmd)) return null;
  const opts = { cmd, dir: process.cwd(), now: Date.now() };
  while (argv.length) {
    const [flag, value] = [argv.shift(), argv.shift()];
    const allowed = cmd === "record" ? ["--dir", "--evidence"] : cmd === "due" ? ["--dir", "--now", "--issues"] : ["--dir", "--now", "--issues", "--evidence"];
    if (value === undefined || !allowed.includes(flag)) return null;
    opts[flag.slice(2)] = value;
  }
  if (cmd === "record" && !opts.evidence) return null;
  if (typeof opts.now === "string") opts.now = Date.parse(opts.now);
  return Number.isFinite(opts.now) ? opts : null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parse(process.argv.slice(2));
    if (!opts) throw new Error(USAGE);
    const issues = opts.issues ? readList(opts.issues) : [];
    const evidence = opts.evidence ? readList(opts.evidence) : [];
    if (opts.cmd === "record") {
      const c = recordFacts(opts.dir, evidence);
      console.log(`follow-up facts: ${c.added} added, ${c.repeated} already kept, ${c.skipped} not facts (kept in the clone's git folder only)`);
    } else {
      console.log((opts.cmd === "due" ? dueLines : followupLines)({ ...opts, issues, evidence }).join("\n"));
    }
  } catch (err) {
    // readList's own messages name the path and a line number, never the content.
    console.error(`retro-actions: ${String(err.message).split("\n")[0]}`);
    process.exitCode = 2;
  }
}
