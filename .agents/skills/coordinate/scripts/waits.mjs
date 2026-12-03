#!/usr/bin/env node
// Lanes waiting on each other, from the issue list the sweep already fetched. It makes no API calls.
//   node waits.mjs --github <issues.json> [--github <prs.json>] --issue <coordination issue>
// Only comments by the repo owner or an approved account count. Lanes share one login, so a headline's lane name says
// who wrote it. On the coordination issue it reads three first lines, and nothing else:
//   Waiting · <lane> → <other lane> · <item> · since <UTC, such as 2026-12-03 09:00 UTC>
//   Done waiting · <lane> → <other lane> · <item>
//   Nudge · <lane> ⇄ <lane> · <item> · <why>
// A lane is idle when for more than 30 min it posted neither of the first two, claimed nothing and made no commit on a
// branch it claimed (local git, so run `git fetch origin --prune` first). It prints one nudge per:
//   - cycle: lanes that wait on each other, however long the loop;
//   - wait of more than 30 min on an idle lane;
//   - idle lane that holds a claim and that neither of the above already names.
// A trusted nudge for the same lanes and items, newer than what the finding rests on, silences it.
// ONRAILS_NOW sets the clock, for tests.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkoutTrust, trustedText } from "../../ask/scripts/github-records.mjs";
import { readLists, utc } from "./orphans.mjs";

const MIN_30 = 30 * 60e3;
const WAIT = /^Waiting · ([^·→]+?) → ([^·→]+?) · ([^·]+?) · since ([^·]+)$/;
const DONE = /^Done waiting · ([^·→]+?) → ([^·→]+?) · ([^·]+)$/;
const SINCE = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::\d{2})?(?: UTC|Z)$/;
const CLAIM = /^Claimed by (.+?) at /;
const BRANCH = /· branch `?([^\s`]+)`?/;

const time = (ts) => Date.parse(ts) || 0;
const firstLine = (c) => String(c.body || "").trimStart().split(/\r?\n/)[0].trimEnd();
/** The issue's trusted comments, oldest first: each one's first line, whole body and time. */
const replies = (row, trust) => (row.comments || []).filter((c) => trustedText(c, trust))
  .map((c) => ({ line: firstLine(c), body: String(c.body || ""), at: time(c.createdAt ?? c.created_at) }))
  .sort((a, b) => a.at - b.at);

/** A `since` time in ms, or null when it isn't a real UTC time (Date.parse rolls 30 February over). */
function sinceTime(text) {
  const m = text.match(SINCE);
  const at = m ? Date.parse(`${m[1]}T${m[2]}Z`) : NaN;
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(`${m[1]}T${m[2]}`) ? at : null;
}

/** A branch name from comment text that git may read, as in orphans.mjs. */
function validBranch(name, cwd) {
  if (!name || name.startsWith("-") || !/^[\p{L}\p{N}_./-]+$/u.test(name)) return false;
  try {
    execFileSync("git", ["check-ref-format", "--branch", name], { cwd, stdio: "ignore" });
    return true;
  } catch {
    return false; // git refuses the name: it can't be a branch
  }
}

/** The branch's last commit time from `origin/` or a local branch, or 0 when neither ref exists here. */
function lastCommit(branch, cwd) {
  if (!validBranch(branch, cwd)) return 0;
  for (const ref of [`refs/remotes/origin/${branch}`, `refs/heads/${branch}`]) {
    try {
      const out = execFileSync("git", ["log", "-1", "--format=%cI", "--end-of-options", ref, "--"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (out) return time(out);
    } catch {
      // No such ref here: try the next one.
    }
  }
  return 0;
}

/** The open waits, and when each lane last posted a record. */
function readThread(thread, seen) {
  const open = new Map();
  for (const { line, at } of thread) {
    const wait = line.match(WAIT);
    const since = wait && sinceTime(wait[4]);
    const done = line.match(DONE);
    const record = since ? wait : done;
    if (!record) continue;
    const [, from, to, item] = record;
    const key = JSON.stringify([from, to, item]);
    seen(from, at);
    if (done) open.delete(key);
    else open.set(key, { from, to, item, at, since: Math.min(since, open.get(key)?.since ?? since) });
  }
  return [...open.values()];
}

/** Each claiming lane's issue numbers, from the last claim on each in-progress issue. */
function readClaims(issues, trust, cwd, seen) {
  const held = new Map();
  for (const row of issues) {
    if (!(row.labels || []).some((l) => (l.name ?? l) === "status:in-progress")) continue;
    const claim = replies(row, trust).filter((c) => CLAIM.test(c.line)).at(-1);
    if (!claim) continue;
    const lane = claim.line.match(CLAIM)[1];
    seen(lane, Math.max(claim.at, lastCommit(claim.body.match(BRANCH)?.[1], cwd)));
    held.set(lane, [...(held.get(lane) ?? []), row.number]);
  }
  return held;
}

/** The groups of lanes that all wait on each other, directly or through others. */
function cycles(waits) {
  const reach = (start) => {
    const found = new Set();
    const todo = [start];
    while (todo.length) {
      const lane = todo.pop();
      for (const w of waits) {
        if (w.from !== lane || found.has(w.to)) continue;
        found.add(w.to);
        todo.push(w.to);
      }
    }
    return found;
  };
  const reached = new Map(waits.map((w) => [w.from, reach(w.from)]));
  const groups = new Map();
  for (const [lane, others] of reached) {
    if (!others.has(lane)) continue;
    const group = [...others].filter((o) => reached.get(o)?.has(lane)).sort();
    groups.set(JSON.stringify(group), group);
  }
  return [...groups.values()];
}

/** A finding: `head` is what its nudge names, `newest` the time a nudge must be after. */
const finding = (lanes, items, why, newest) => ({ head: `${lanes.join(" ⇄ ")} · ${items.join(", ")}`, why, newest });

/** One nudge line for each finding that has none yet. */
export function findNudges({ issues, number, now = Date.now(), cwd = process.cwd(), trust = checkoutTrust(cwd) }) {
  const coordination = issues.find((row) => row.number === number);
  if (!coordination) return null;
  const thread = replies(coordination, trust);
  const last = new Map();
  const seen = (lane, at) => last.set(lane, Math.max(at, last.get(lane) ?? 0));
  const waits = readThread(thread, seen);
  const held = readClaims(issues, trust, cwd, seen);
  const idle = (lane) => now - (last.get(lane) ?? 0) > MIN_30;

  const found = [];
  const named = new Set();
  const looped = new Set();
  for (const group of cycles(waits)) {
    const inside = waits.filter((w) => group.includes(w.from) && group.includes(w.to));
    for (const w of inside) looped.add(w);
    for (const lane of group) named.add(lane);
    const items = [...new Set(inside.map((w) => w.item))].sort();
    // One lane waiting on itself is a loop too: it is named twice, as every nudge names two.
    const lanes = group.length === 1 ? [group[0], group[0]] : group;
    found.push(finding(lanes, items, "they wait on each other, so one of them has to go first", Math.max(...inside.map((w) => w.at))));
  }
  for (const w of waits) {
    if (looped.has(w) || now - w.since <= MIN_30 || !idle(w.to)) continue;
    named.add(w.from).add(w.to);
    const why = `${w.from} has waited since ${utc(w.since)} and ${w.to} has posted no record and made no commit in 30 min`;
    found.push(finding([w.from, w.to], [w.item], why, Math.max(w.at, last.get(w.to) ?? 0)));
  }
  for (const [lane, numbers] of held) {
    if (named.has(lane) || !idle(lane)) continue;
    const items = numbers.sort((a, b) => a - b).map((n) => `#${n}`);
    found.push(finding([lane, lane], items, `idle with work: no record and no commit since ${utc(last.get(lane))}`, last.get(lane)));
  }

  const nudged = ({ head, newest }) => thread.some((c) => c.at > newest && c.line.startsWith(`Nudge · ${head} · `));
  return found.filter((f) => !nudged(f)).map((f) => `Nudge · ${f.head} · ${f.why}`);
}

function main(argv) {
  const after = (flag) => argv.flatMap((a, i) => (a === flag && argv[i + 1] ? [argv[i + 1]] : []));
  const files = after("--github");
  const number = Number(after("--issue")[0]);
  if (!files.length || !Number.isSafeInteger(number)) {
    console.log("Usage: waits.mjs --github <issues.json> [--github <prs.json>] --issue <coordination issue>");
    return 2;
  }
  const now = process.env.ONRAILS_NOW ? time(process.env.ONRAILS_NOW) : Date.now();
  const lines = findNudges({ issues: readLists(files).issues, number, now });
  if (!lines) {
    console.log(`#${number} isn't in the issue list: is the coordination issue open?`);
    return 2;
  }
  console.log(lines.length ? lines.join("\n") : "No waits to nudge.");
  return 0;
}

/** True when node started this file, also through a symlinked file or folder, as in orphans.mjs. */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
