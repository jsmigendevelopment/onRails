#!/usr/bin/env node
// The numbers for /retro (#830), from code, so a model only judges them. For one scope it reads git, the saved output
// of gh (pull requests and issues), the insights records (docs/insights/), the earlier retros (docs/retros/) and
// optionally a session transcript, and prints merges, reviews, send-backs with their reasons, fix rounds, failed checks,
// needs-human items and the last retro's actions. Every fact names its source. It writes no file but --owners-out, and
// it calls no API and no model.
//   node retro-collect.mjs --kind prs --since <start> > <tmp>/prs.raw.json && node .agents/skills/ask/scripts/edit-data.mjs < <tmp>/prs.raw.json > <tmp>/prs.json
//   node retro-collect.mjs --kind issues --since <start> > <tmp>/issues.raw.json && node .agents/skills/ask/scripts/edit-data.mjs < <tmp>/issues.raw.json > <tmp>/issues.json
// (retro-collect.mjs reads every page and exits 1 on an incomplete source, so these lists are never cut at a row count.)
// A source it could not finish is passed as --incomplete prs|issues (#3632): the coverage line then says incomplete.
//   node retro-gather.mjs --scope <name> [--since 4h|2d|1w|today|week|<ISO time>] [--until <ISO time>] [--prs <file>]
//        [--issues <file>] [--incomplete prs|issues]... [--transcript <file.jsonl> [--owners-out <file>]] [--dir <repo>] [--now <ISO time>] [--fetch-failed] [--json]
// Nothing to report (no merge, pull request, commit, record, needs-human item or owner message in the window): it prints
// "nothing to retro" and exits 0, so a timer starts no model. Exit 2: a bad argument or file.
// --since defaults to 7d, or to a transcript's first time. --owners-out saves the owner's messages once, to search.
import { checkoutTrust, trustedText } from "../../ask/scripts/github-records.mjs";
import { realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { minutes } from "./insights-record.mjs";
import { SOURCES } from "./retro-window.mjs";
import { flat, gitBehind, gitCommits, gitTrackingTip, inWindow, outcome, previousRetro, readInsights, readList, readTranscript, refLabel, refState, retroActions } from "./retro-sources.mjs";

const HOUR = 36e5;
const USAGE = "usage: retro-gather.mjs --scope <name> [--since 4h|2d|1w|today|week|<ISO time>] [--until <ISO time>] [--prs <file>] [--issues <file>] [--incomplete prs|issues] [--transcript <file>] [--owners-out <file>] [--dir <repo>] [--now <ISO time>] [--fetch-failed] [--json]";
const round = (n) => Math.round(n * 10) / 10;
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?)?$/;

/** A full ISO date (2026-11-28) or date and time (2026-11-28T12:00Z) as milliseconds. NaN for anything else, so Date.parse never guesses ("5 " is May 2001 to it) and a day that does not exist (02-31) is no date. */
export function parseIso(text) {
  const m = ISO.exec(text);
  if (!m) return NaN;
  const [year, month, day, hour = 0, minute = 0, second = 0] = m.slice(1).map(Number);
  const day0 = new Date(0); // Date.UTC maps years 0 to 99 to 1900 plus the year, so the year is set on its own
  day0.setUTCFullYear(year, month - 1, day);
  if (day0.getUTCMonth() !== month - 1 || day0.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return NaN;
  return Date.parse(text);
}

/** A time as milliseconds: 4h, 2d, 1w, today, week, or an ISO time. NaN when it is none of those (a bare number has no unit, so it is not guessed). */
export function parseTime(text, now) {
  const rel = /^(\d+)([hdw])$/.exec(text);
  if (rel) return now - Number(rel[1]) * { h: HOUR, d: 24 * HOUR, w: 7 * 24 * HOUR }[rel[2]];
  if (text === "week") return now - 7 * 24 * HOUR;
  if (text === "today") return Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
  return parseIso(text);
}

/** The label names of an issue: objects with a name, plain strings, or one string. Anything else is no label. */
const labelsOf = (item) => [item.labels].flat().map((l) => (typeof l === "string" ? l : l?.name)).filter((n) => typeof n === "string");
const lines = (pr) => (Number.isFinite(pr.additions) ? pr.additions + (pr.deletions ?? 0) : null);
const pull = (pr) => ({ number: pr.number, title: flat(pr.title), openedAt: pr.createdAt, mergedAt: pr.mergedAt ?? null, lines: lines(pr),
  hours: pr.mergedAt && pr.createdAt ? round((Date.parse(pr.mergedAt) - Date.parse(pr.createdAt)) / HOUR) : null });
const tally = (items, key) => Object.fromEntries([...items.reduce((m, i) => m.set(key(i), (m.get(key(i)) ?? 0) + 1), new Map())].sort(([a], [b]) => a.localeCompare(b)));

function pullRequests(list, w) {
  const merged = list.filter((p) => p.mergedAt && inWindow(p.mergedAt, w)).map(pull);
  return {
    merged, medianHours: median(merged.map((p) => p.hours).filter((h) => h !== null)),
    opened: list.filter((p) => inWindow(p.createdAt, w) && !(p.mergedAt && inWindow(p.mergedAt, w))).map(pull),
    closedUnmerged: list.filter((p) => !p.mergedAt && p.closedAt && inWindow(p.closedAt, w)).map(pull),
  };
}

/** Reasons work went back come from a record's send_back, or "checks" for a red check (decision 380-1). */
function fromRecords(records) {
  const by = (kind) => records.filter((r) => r.kind === kind);
  const reviews = by("review");
  const ended = records.filter((r) => r.kind === "job" && r.outcome !== "started" && r.outcome !== "pr-opened");
  const mins = ended.map(minutes).filter((m) => m !== null);
  return {
    records: records.length,
    reviews: { total: reviews.length, pass: reviews.filter((r) => r.verdict === "pass").length, changes: reviews.filter((r) => r.verdict === "changes").length,
      items: reviews.filter((r) => r.verdict === "changes").map((r) => ({ pr: r.pr, round: r.round, must: r.must, file: r.file })) },
    sendBacks: records.filter((r) => r.send_back || (r.kind === "check" && r.state === "failure"))
      .map((r) => ({ reason: flat(r.send_back ?? "checks"), pr: r.pr ?? null, issue: r.issue ?? null, file: r.file })),
    fixRounds: by("fix-round").map((r) => ({ pr: r.pr ?? null, round: r.round, fixed: r.fixed, file: r.file })),
    failedChecks: by("check").filter((r) => r.state === "failure").map((r) => ({ pr: r.pr ?? null, step: flat(r.failed_step ?? "unknown"), flakyRerun: r.flaky_rerun === true, file: r.file })),
    jobs: { ended: ended.length, byJob: tally(ended, (r) => r.job ?? "unknown"), minutes: mins.reduce((a, b) => a + b, 0), timed: mins.length },
    notes: by("note").map((r) => ({ kind: flat(r.kind_of), belongs: flat(r.belongs), text: flat(r.text), file: r.file })),
  };
}

function needsHuman(list, w) {
  const mine = list.filter((i) => labelsOf(i).includes("needs-human")).map((i) => ({ number: i.number, title: flat(i.title), state: String(i.state ?? "").toLowerCase() }));
  const hit = (field) => new Set(list.filter((i) => i[field] && inWindow(i[field], w)).map((i) => i.number));
  const [opened, closed] = [hit("createdAt"), hit("closedAt")];
  return { opened: mine.filter((i) => opened.has(i.number)), closed: mine.filter((i) => closed.has(i.number)), stillOpen: mine.filter((i) => i.state === "open").length };
}

/** The previous retro's actions, each with the state of the issues it names (when the issue list was given). */
function previous(prev, issues) {
  if (!prev) return null;
  const state = new Map(issues.map((i) => [i.number, String(i.state ?? "").toLowerCase()]));
  return { file: prev.file, actions: prev.actions.map((a) => ({ ...a, issues: a.refs.map((r) => ({ ref: refLabel(r), number: typeof r === "number" ? r : null, state: refState(r, state) })) })) };
}

/**
 * The window's evidence coverage (#3632): merged pull requests are the eligible changes, those with a review record are
 * the inspected ones, counted apart. Full only when both lists were read whole and every eligible change was inspected.
 */
export function coverage(merged, notInspected, read, incomplete = []) {
  const eligible = merged.length;
  const inspected = eligible - notInspected;
  const unread = SOURCES.filter((s) => !read[s] && !incomplete.includes(s));
  const status = incomplete.length || unread.length ? "incomplete" : inspected < eligible ? "partial" : "full";
  return { eligible, inspected, status, incomplete: [...incomplete].sort(), unread };
}

/** Everything the scope holds, as data. `opts`: scope, window { from, to }, dir, prs, issues, transcript, now. */
export function gather(opts) {
  const { window: w, dir } = opts;
  const trust = checkoutTrust(dir);
  const read = (list = []) => list.map((r) => trustedText(r, trust) ? r : { ...r, title: "" });
  const prs = pullRequests(read(opts.prs ?? []), w);
  const insights = readInsights(dir, w);
  const trackingTip = opts.fetchFailed ? null : gitTrackingTip(dir);
  const localCommits = gitCommits(dir, w) ?? [];
  const behind = trackingTip ? gitBehind(dir, trackingTip) : null;
  // Keep the standalone HEAD walk so the tracking tip cannot change Git's date pruning on local history.
  const upstreamCommits = trackingTip && behind !== 0 ? gitCommits(dir, w, trackingTip) ?? [] : [];
  const commits = [...upstreamCommits, ...localCommits];
  const recordsNotLanded = prs.merged.filter((p) => !insights.reviewedPrs.has(p.number)).length;
  const recordCounts = fromRecords(insights.records);
  const warnings = [];
  if (opts.fetchFailed) warnings.push("warning: git fetch failed, counting local commits");
  else if (!trackingTip) warnings.push("warning: no origin tracking ref, counting local commits");
  if (prs.merged.length) {
    const missing = [];
    if (!commits.length) missing.push("zero commits");
    if (!recordCounts.reviews.total) missing.push("zero reviews");
    if (missing.length) warnings.push(`warning: merges in window with ${missing.join(" and ")}`);
  }
  const today = new Date(opts.now).toISOString().slice(0, 10);
  const earlier = previousRetro(dir, today, `${today}-${opts.scope}.md`);
  const states = new Map((opts.issues ?? []).map((i) => [i.number, String(i.state ?? "").toLowerCase()]));
  const carried = retroActions(dir, today, `${today}-${opts.scope}.md`).actions.filter((a) => a.open).map((a) => ({ ...a, outcome: outcome(a, states) }));
  const data = {
    scope: opts.scope, from: new Date(w.from).toISOString(), to: new Date(w.to).toISOString(), read: { prs: opts.prs != null, issues: opts.issues != null },
    commits, behind, recordsNotLanded, warnings, pulls: prs,
    coverage: coverage(prs.merged, recordsNotLanded, { prs: opts.prs != null, issues: opts.issues != null }, opts.incomplete ?? []),
    insights: recordCounts, skippedFiles: insights.skipped, unsafeEntries: insights.unsafe + earlier.unsafe,
    needsHuman: needsHuman(read(opts.issues ?? []), w),
    transcript: opts.transcript ? { turns: opts.transcript.turns, owner: opts.transcript.owner.length, toolCalls: opts.transcript.toolCalls } : null,
    previous: previous(earlier.retro, opts.issues ?? []),
    carried,
  };
  data.quiet = !(data.commits.length || prs.merged.length || prs.opened.length || prs.closedUnmerged.length || data.insights.records
    || data.needsHuman.opened.length || data.needsHuman.closed.length || data.transcript?.owner);
  return data;
}

const hm = (iso) => iso.slice(0, 16).replace("T", " ");
const few = (items, f, max = 8) => [...items.slice(0, max).map(f), ...(items.length > max ? [`  ...and ${items.length - max} more (see --json)`] : [])];
const pr = (n) => (n == null ? "no pull request" : `#${n}`);

/** The numbers as plain lines, each fact with its source. */
export function render(d) {
  const head = `${d.scope}, ${hm(d.from)} to ${hm(d.to)} UTC`;
  if (d.quiet) return `nothing to retro: ${head}. No merge, pull request, commit, record, needs-human item or owner message in this window.\n`;
  const p = d.pulls, i = d.insights;
  const out = [`retro numbers · ${head}`];
  if (d.behind > 0) out.push(`behind by ${d.behind}`);
  out.push(`commits: ${d.commits.length} [git log]`);
  if (!d.read.prs) out.push("pull requests: not read (pass --prs <file> saved by retro-collect.mjs --kind prs)");
  else {
    out.push(`merged pull requests: ${p.merged.length}${p.medianHours === null ? "" : `, median ${p.medianHours} h from open to merge`} [prs file]`);
    out.push(...few(p.merged, (m) => `  #${m.number} ${m.title} · merged ${hm(m.mergedAt)}${m.hours === null ? "" : ` · ${m.hours} h`}${m.lines === null ? "" : ` · ${m.lines} lines`}`));
    out.push(`opened, not merged: ${p.opened.length} · closed without merging: ${p.closedUnmerged.length} [prs file]`);
  }
  out.push(`insights records: ${i.records} · jobs ended: ${i.jobs.ended}${i.jobs.ended ? ` (${Object.entries(i.jobs.byJob).map(([k, n]) => `${k} ${n}`).join(", ")})` : ""}, ${i.jobs.timed} timed, ${i.jobs.minutes} min in total [docs/insights]`);
  out.push(`reviews: ${i.reviews.total} (${i.reviews.pass} pass, ${i.reviews.changes} changes) [docs/insights]`);
  out.push(coverageLine(d.coverage));
  if (d.recordsNotLanded) out.push(`records not landed: ${d.recordsNotLanded} PRs`);
  out.push(...few(i.reviews.items, (r) => `  ${pr(r.pr)} round ${r.round}, ${r.must} must-fix [${r.file}]`));
  out.push(`send-backs: ${i.sendBacks.length}${i.sendBacks.length ? ` (${Object.entries(tally(i.sendBacks, (s) => s.reason)).map(([k, n]) => `${k} ${n}`).join(", ")})` : ""}`);
  out.push(...few(i.sendBacks, (s) => `  ${s.reason} · ${pr(s.pr)} [${s.file}]`));
  out.push(`fix rounds: ${i.fixRounds.length}`);
  out.push(...few(i.fixRounds, (f) => `  ${pr(f.pr)} round ${f.round}, ${f.fixed} fixed [${f.file}]`));
  out.push(`failed checks: ${i.failedChecks.length}`);
  out.push(...few(i.failedChecks, (c) => `  ${pr(c.pr)} failed at "${c.step}"${c.flakyRerun ? " (rerun was flaky)" : ""} [${c.file}]`));
  const h = d.needsHuman;
  out.push(d.read.issues ? `needs-human: ${h.opened.length} opened, ${h.closed.length} closed, ${h.stillOpen} open now [issues file]` : "needs-human: not read (pass --issues <file> saved by retro-collect.mjs --kind issues)");
  out.push(...few([...h.opened.map((x) => ({ ...x, what: "opened" })), ...h.closed.map((x) => ({ ...x, what: "closed" }))], (x) => `  #${x.number} ${x.what}: ${x.title}`));
  if (i.notes.length) out.push(`notes: ${i.notes.length}`, ...few(i.notes, (n) => `  ${n.kind} (${n.belongs}): ${n.text} [${n.file}]`));
  if (d.transcript) out.push(`transcript: ${d.transcript.turns} turns, ${d.transcript.owner} owner messages, ${d.transcript.toolCalls} tool calls [transcript file]`);
  if (d.skippedFiles) out.push(`skipped: ${d.skippedFiles} files in docs/insights that are not records`);
  if (d.unsafeEntries) out.push(`skipped: ${d.unsafeEntries} entries in docs/insights or docs/retros that are named pipes or links leaving the repo (not opened)`);
  out.push(previousLine(d.previous));
  if (d.carried.length) out.push(`carried actions: ${d.carried.length} [docs/retros]`, ...d.carried.map((a) => `  ${a.id} ${a.action || a.finding} · owner ${a.owner} · due ${a.due || "next run"} · ${a.disposition || "act"} · ${a.outcome} [${a.file}]`));
  return out.join("\n") + "\n";
}

function coverageLine(c) {
  const why = [...c.incomplete.map((s) => `${s} source incomplete`), ...c.unread.map((s) => `${s} not read`)];
  return `coverage: ${c.inspected} of ${c.eligible} eligible changes inspected · ${c.status}${why.length ? ` (${why.join(", ")})` : ""} [prs file, docs/insights]`;
}

function previousLine(prev) {
  if (!prev) return "previous retro: none";
  const rows = prev.actions.map((a) => `  ${a.action || a.finding} · owner ${a.owner} · check: ${a.check} · ${a.issues.length ? a.issues.map((x) => `${x.ref} ${x.state}`).join(", ") : "no issue named"}`);
  return [`previous retro: ${prev.file}, ${prev.actions.length} actions`, ...rows].join("\n");
}

function parseArgs(argv) {
  const opts = {};
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k];
    if (a === "--json") opts.json = true;
    else if (a === "--fetch-failed") opts.fetchFailed = true;
    else if (a === "--incomplete" && SOURCES.includes(argv[k + 1])) opts.incomplete = [...new Set([...(opts.incomplete ?? []), argv[++k]])];
    else if (["--scope", "--since", "--until", "--prs", "--issues", "--transcript", "--owners-out", "--dir", "--now"].includes(a) && argv[k + 1] !== undefined) opts[a.slice(2)] = argv[++k];
    else return null;
  }
  return opts.scope && /^[a-z0-9][a-z0-9-]*$/.test(opts.scope) ? opts : null;
}

/** Prints the numbers for the scope the arguments name; returns the exit code. */
export function main(argv) {
  const opts = parseArgs(argv);
  if (!opts) return process.stderr.write(`${USAGE}\n(--scope is a short lower-case name, like thread, run, window or project)\n`), 2;
  try {
    if (opts.since && /^\d+$/.test(opts.since)) return process.stderr.write(`--since ${opts.since} has no unit: write ${opts.since}h (hours), ${opts.since}d (days) or ${opts.since}w (weeks), or an ISO time\n`), 2;
    for (const flag of ["until", "now"]) {
      if (opts[flag] === "") return process.stderr.write(`--${flag} is empty: give a full ISO time like 2026-11-28 or 2026-11-28T12:00:00Z, or leave --${flag} out\n`), 2;
    }
    const now = opts.now !== undefined ? parseIso(opts.now) : Date.now();
    const transcript = opts.transcript ? readTranscript(opts.transcript) : null;
    // A transcript's own first time was already read by Date.parse in readTranscript; only what the person typed is held to the strict form.
    const from = opts.since === undefined && transcript?.first ? Date.parse(transcript.first) : parseTime(opts.since ?? "7d", now);
    const to = opts.until !== undefined ? parseIso(opts.until) : (transcript?.last ? Math.max(now, Date.parse(transcript.last)) : now);
    if (![now, from, to].every(Number.isFinite) || from >= to) return process.stderr.write(`${USAGE}\n(the times must be full ISO times, like 2026-11-28 or 2026-11-28T12:00:00Z, and --since before --until)\n`), 2;
    if (transcript && opts["owners-out"]) writeFileSync(opts["owners-out"], transcript.owner.map((m, n) => `## ${n + 1}\n${m}\n`).join("\n"));
    const data = gather({ scope: opts.scope, window: { from, to }, dir: resolve(opts.dir ?? "."), now, transcript, fetchFailed: opts.fetchFailed, incomplete: opts.incomplete,
      prs: opts.prs ? readList(opts.prs) : null, issues: opts.issues ? readList(opts.issues) : null });
    if (!opts.json) {
      for (const warning of data.warnings) process.stderr.write(warning + "\n");
      if (data.quiet && data.behind > 0) process.stderr.write(`behind by ${data.behind}\n`);
    }
    process.stdout.write(opts.json ? JSON.stringify(data, null, 2) + "\n" : render(data));
    return 0;
  } catch (err) {
    return process.stderr.write(`${err.message}\n`), 2;
  }
}

/** True when node started this file, also through a symlinked file or folder (#506, as in flow.mjs). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
