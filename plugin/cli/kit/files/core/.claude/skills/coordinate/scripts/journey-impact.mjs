#!/usr/bin/env node
// journey-impact: which user journeys need a fresh check after a decision or contract changes (#3211, slice 1).
// Read-only: it reads the brain index that `npx onrails brain index` already saved, the plan's Slices table and the
// board's Uplink acceptance records, and writes nothing. Library: research/onrails-3144 (rank 6).
//   node journey-impact.mjs [dir] [--index <file>] [--plan <file>] [--evidence <file>] [--json]
// A journey is one row of the plan's Slices table (docs/pyramid.md) that names a journey check. What it uses is what
// the row cites: "decision 12-1", and backticked topic ids (`contract:pay`, `map:usage-records`) or repo paths
// (`src/pay.ts`, a `file:` topic in the index). Its proof is an Uplink acceptance record whose outcome ID is the
// slice's slug; proof is current only at the index's revision. Exit 0 report, 1 bad option, 2 no usable index.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { readFeed } from "./uplink.mjs";

const TOPIC = /^(?:map|trap|digest|decision|contract|file):\S+$/;
const USAGE = "Use: node journey-impact.mjs [dir] [--index <file>] [--plan <file>] [--evidence <file>] [--json]";

export const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

/** What one plan row uses: cited decisions, backticked topic ids and backticked repo paths. Sorted, no repeats. */
export function uses(text) {
  const found = new Set();
  for (const m of text.matchAll(/\b[Dd]ecisions? (\d+-\d+)\b/g)) found.add(`decision:${m[1]}`);
  for (const m of text.matchAll(/`([^`\s]+)`/g)) {
    if (TOPIC.test(m[1])) found.add(m[1]);
    else if (/[/.]/.test(m[1])) found.add(`file:${m[1].replace(/^\.\//, "")}`);
  }
  return [...found].sort();
}

/** The journeys in a plan: each Slices table row with a journey check. A plan without that table has none. */
export function planJourneys(text) {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length - 1; i++) {
    if (!lines[i].trim().startsWith("|")) continue;
    const header = cells(lines[i]).map((h) => h.toLowerCase());
    const col = header.findIndex((h) => h === "journey check" || h === "journey");
    if (col === -1 || header[0] !== "slice" || !/^\s*\|?\s*:?-/.test(lines[i + 1])) continue;
    const journeys = [];
    for (let j = i + 2; j < lines.length && lines[j].trim().startsWith("|"); j++) {
      const row = cells(lines[j]);
      if (!row[0] || !row[col]) continue;
      journeys.push({ id: slug(row[0]), slice: row[0], check: row[col], uses: uses(lines[j]) });
    }
    return journeys;
  }
  return [];
}

/** Why each topic changed in the index's last run: its own change, a replacing decision, a move, or a stale mark. */
function causes(index) {
  const r = index.last_run, out = new Map();
  const add = (id, why) => (out.get(id) ?? out.set(id, []).get(id)).push(why);
  for (const id of r.changed) add(id, { changed: id });
  for (const id of r.removed) add(id, { removed: id });
  for (const m of r.moved) add(m.from, { moved: m.to });
  for (const c of r.reconcile) add(`decision:${c.replaces}`, { replaced_by: `decision:${c.decision}`, scope: c.scope, part: c.part });
  for (const id of r.restatus) if (!out.has(id)) add(id, { restatus: id });
  for (const [id, m] of Object.entries(index.stale ?? {})) for (const b of m.because) add(id, { stale_because: b });
  return out;
}

/** The changed topics a topic's stale marks lead back to, following marks through at most `depth` steps. */
function roots(id, why, depth = 4) {
  const found = new Set();
  const walk = (at, d) => {
    const list = why.get(at) ?? [];
    for (const w of list) {
      if (w.stale_because && d > 0 && why.has(w.stale_because)) walk(w.stale_because, d - 1);
      else found.add(w.replaced_by ?? w.stale_because ?? at);
    }
  };
  walk(id, depth);
  return [...found].sort();
}

/** The newest acceptance record per outcome. */
function proofs(feed) {
  const out = new Map();
  for (const e of feed) if (e.type === "acceptance" && (!out.has(e.outcomeId) || e.ts > out.get(e.outcomeId).ts)) out.set(e.outcomeId, e);
  return out;
}

/**
 * The impact report: the changed decisions, the stale consumers, and each affected journey with the change it traces
 * to and its newest proof. Journeys lacking current proof come first, never-proven and then oldest proof first.
 * Unaffected journeys are only counted. Pure: plain data in, plain data out.
 */
export function journeyImpact({ index, journeys, feed = [] }) {
  const why = causes(index), proof = proofs(feed);
  const decisions = index.last_run.reconcile.map((c) => ({
    decision: c.decision, replaces: c.replaces, scope: c.scope, part: c.part, kept: c.kept, rule: c.rule, status: c.status,
  }));
  const consumers = Object.entries(index.stale ?? {}).map(([id, m]) => ({ id, because: m.because, since: m.since }));
  const affected = [], unaffected = [];
  for (const j of journeys) {
    const via = j.uses.filter((u) => why.has(u)).map((u) => ({ uses: u, changes: roots(u, why) }));
    if (!via.length) { unaffected.push(j.id); continue; }
    const p = proof.get(j.id);
    const last = p ? { ts: p.ts, sha: p.sha, run: p.runId } : null;
    affected.push({ id: j.id, slice: j.slice, check: j.check, via, proof: last, current: !!p && p.sha === index.revision });
  }
  const age = (a) => a.current ? 2 : a.proof ? 1 : 0;
  affected.sort((a, b) => age(a) - age(b) || (a.proof?.ts ?? "").localeCompare(b.proof?.ts ?? "") || a.id.localeCompare(b.id));
  return {
    revision: index.revision ?? null, previous_revision: index.last_run.previous_revision ?? null, baseline: !!index.last_run.baseline,
    decisions, consumers, affected, unaffected: unaffected.sort(), missing_proof: affected.filter((a) => !a.current).length,
  };
}

/** The report a person reads. */
export function summary(r) {
  const short = (sha) => sha?.slice(0, 12) ?? "unknown";
  const lines = [`journey impact at ${short(r.revision)} since ${short(r.previous_revision)}: ${r.affected.length} affected, ${r.unaffected.length} unaffected, ${r.missing_proof} missing current proof`];
  if (r.baseline) lines.push("the index is a baseline: nothing to compare yet");
  for (const d of r.decisions) lines.push(`decision ${d.decision} replaces ${d.replaces} ${d.scope === "partial" ? `in part (${d.part ?? "a part"})` : "whole"}; ${d.replaces} is now ${d.status}. Rule: ${d.rule}`);
  for (const c of r.consumers) lines.push(`stale consumer: ${c.id} (because ${c.because.join(", ")} changed)`);
  for (const a of r.affected) {
    const proof = a.current ? `current proof ${a.proof.run}` : a.proof ? `oldest proof ${a.proof.ts} at ${short(a.proof.sha)}` : "never proven";
    lines.push(`journey ${a.id}: ${proof}. Check: ${a.check}. Via ${a.via.map((v) => `${v.uses} ← ${v.changes.join(", ")}`).join("; ")}`);
  }
  return lines.join("\n");
}

function parse(argv) {
  const opts = { values: {}, args: [], json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (["--index", "--plan", "--evidence"].includes(a)) {
      if (!argv[i + 1] || argv[i + 1].startsWith("-")) return { error: `${a} needs a file` };
      opts.values[a.slice(2)] = argv[++i];
    } else if (a === "--json") opts.json = true;
    else if (a.startsWith("-")) return { error: `Unknown option: ${a}` };
    else opts.args.push(a);
  }
  return opts;
}

const text = (file) => { try { return readFileSync(file, "utf8"); } catch { return null; } };

/** The CLI. Returns the exit code. */
export function main(argv, out = console.log, err = console.error) {
  const opts = parse(argv);
  if (opts.error || opts.args.length > 1) return err(opts.error ?? USAGE), 1;
  const root = resolve(opts.args[0] ?? ".");
  const indexFile = opts.values.index ?? join(root, ".onrails", "brain", "index.json");
  let index;
  try { index = JSON.parse(text(indexFile)); } catch { index = null; }
  if (!index?.last_run || !index.topics) return err(`journey-impact: no brain index at ${indexFile}. Run npx onrails brain index first.`), 2;
  const planFile = opts.values.plan ?? join(root, "docs", "pyramid.md");
  const plan = text(planFile);
  if (plan === null) err(`journey-impact: no plan at ${planFile}, so no journeys to trace.`);
  const evidence = opts.values.evidence ?? join(homedir(), ".onrails", "boards", `${basename(root)}.uplink.jsonl`);
  const report = journeyImpact({ index, journeys: planJourneys(plan ?? ""), feed: readFeed(evidence) });
  out(opts.json ? JSON.stringify(report, null, 2) : summary(report));
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = main(process.argv.slice(2));
