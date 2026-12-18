// Autopilot's health check (#2393). No model and no API calls: it reads what health-collect.mjs saved.
//   node health.mjs check [--json]     the waste alarm first, the sweep's age, then one line per project.
//                                      Exit 1 when any PR is stuck (the doctor's cue) or one action repeats on one PR
//                                      (the waste alarm, #2429), 0 when neither, 2 on a usage error.
//   node health.mjs waste              the waste alarm alone. Exit 1, naming each PR, when one action ran 3+ times on
//                                      it in 2h; 0 when none.
//   node health.mjs record --repo <owner/repo> --pr <n> --action <name> [--head <sha>] [--outcome noop|changed|rate-limit]
//                                      one line in the action log; every fix round and every rate-limit hit is recorded
//   node health.mjs fix-gate --repo <owner/repo> --pr <n> --head <sha>
//                                      fix, review (one no-op round at this head) or blocker (two), the no-op cap
// A source that failed to read prints `unknown since <time>`, never 0 (no false calm). A stall clock runs only while a
// lane has ready work and isn't paused. A running process is shown, never counted as progress: only a merge is.
// State lives in ONRAILS_HEALTH_DIR (default ~/.onrails/health): snapshot.json, last-sweep.json, actions.jsonl.
// ONRAILS_NOW sets the clock, for tests.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HOUR = 3600_000;
export const STUCK_AGE_H = 24;
export const UNTOUCHED_H = 2;
export const STALL_H = 3;
export const STUCK_LABELS = ["needs-human", "blocker", "status:blocked"];
const WASTE_WINDOW_H = 2;
const WASTE_REPEATS = 3;

/** The folder the collector, the check and the doctor share. */
export const stateDir = () => process.env.ONRAILS_HEALTH_DIR || join(homedir(), ".onrails", "health");
/** The clock, or ONRAILS_NOW in tests. */
export const now = () => (process.env.ONRAILS_NOW ? Date.parse(process.env.ONRAILS_NOW) : Date.now());

const hoursSince = (iso, t) => (t - Date.parse(iso)) / HOUR;
const fmtH = (h) => `${h.toFixed(1)}h`;

/** The parsed JSON file, or null when it doesn't exist. */
export function readJson(file) {
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

/** Every action log row, oldest first. A line that isn't JSON is a fault, never skipped. */
export function readActions(dir = stateDir()) {
  const file = join(dir, "actions.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((line, i) => {
    try {
      return JSON.parse(line);
    } catch (error) {
      throw new Error(`actions.jsonl line ${i + 1} is not JSON: ${error.message}`);
    }
  });
}

/** Appends one row to the action log. */
export function appendAction(row, dir = stateDir()) {
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, "actions.jsonl"), JSON.stringify({ at: new Date(now()).toISOString(), ...row }) + "\n");
}

/** Why a PR is stuck (older than a day, or a needs-human or blocker label), or null. */
export function stuckReason(pr, t) {
  const labels = STUCK_LABELS.filter((name) => (pr.labels || []).includes(name));
  if (labels.length) return `labelled ${labels.join(", ")}`;
  const age = hoursSince(pr.created_at, t);
  return age > STUCK_AGE_H ? `open ${fmtH(age)}` : null;
}

const recentActions = (actions, t) => actions.filter((row) => hoursSince(row.at, t) <= WASTE_WINDOW_H);

/** One line per PR and action repeated 3 or more times in the last 2h: the loop is spending runs on it. */
export function repeatLines(actions, t) {
  const repeats = new Map();
  for (const row of recentActions(actions, t).filter((r) => r.pr)) {
    const key = `${row.repo}#${row.pr} ${row.action}`;
    repeats.set(key, (repeats.get(key) || 0) + 1);
  }
  return [...repeats].filter(([, n]) => n >= WASTE_REPEATS).map(([key, n]) => `waste: ${key} ×${n} in ${WASTE_WINDOW_H}h`);
}

/** The waste alarm's lines: one action repeated on one PR, rate-limit hits and no-op rounds, all in the last 2h. */
export function wasteLines(actions, t) {
  const recent = recentActions(actions, t);
  const lines = repeatLines(actions, t);
  const limits = recent.filter((row) => row.outcome === "rate-limit").length;
  const noops = recent.filter((row) => row.outcome === "noop").length;
  if (limits) lines.push(`waste: ${limits} rate-limit hit${limits > 1 ? "s" : ""} in ${WASTE_WINDOW_H}h`);
  if (noops) lines.push(`waste: ${noops} no-op round${noops > 1 ? "s" : ""} in ${WASTE_WINDOW_H}h`);
  return lines.length ? lines : [`waste: none in ${WASTE_WINDOW_H}h`];
}

/** The no-op cap at one head: fix, review after one no-op fix round, blocker after two. */
export function fixGate(actions, repo, pr, head) {
  const noops = actions.filter((r) => r.repo === repo && String(r.pr) === String(pr) && r.head === head && r.action === "fix" && r.outcome === "noop").length;
  return noops >= 2 ? "blocker" : noops === 1 ? "review" : "fix";
}

/** The sweep line: its age, or `sweep overdue` after two intervals or when none ever finished. */
export function sweepLine(last, intervalMin, t) {
  if (!last) return "sweep overdue: no sweep has completed";
  const ageMin = (t - Date.parse(last.at)) / 60_000;
  const notRead = last.not_read?.length ? `, not read: ${last.not_read.join(", ")}` : "";
  const what = `last completed ${Math.round(ageMin)} min ago (${last.rows} rows${notRead})`;
  return ageMin > 2 * intervalMin ? `sweep overdue: ${what}` : `sweep: ${what}`;
}

const unknown = (err) => `unknown since ${err.since}`;

/** The lane's state: paused, stalled, ok, or unknown when a read it needs failed. A lane with no ready work never flags. */
function laneState(p, t) {
  if (p.ready_error) return `lane ${unknown(p.ready_error)}`;
  if (!p.ready) return "lane idle (no ready work)";
  if (p.paused) return "paused";
  if (p.merged_error) return `lane ${unknown(p.merged_error)}`;
  const since = p.last_merge_at ? hoursSince(p.last_merge_at, t) : Infinity;
  return since > STALL_H ? `stalled (${p.ready} ready, no merge in ${p.last_merge_at ? fmtH(since) : "ever"})` : "ok";
}

/** One project's line and its stuck PRs. */
export function projectReport(p, t) {
  const parts = [laneState(p, t)];
  parts.push(p.merged_error ? `last merge ${unknown(p.merged_error)}` : p.last_merge_at ? `last merge ${fmtH(hoursSince(p.last_merge_at, t))} ago` : "no merge yet");
  let stuck = [];
  if (p.prs_error) parts.push(`PRs ${unknown(p.prs_error)}`);
  else {
    const untouched = p.prs.filter((pr) => hoursSince(pr.updated_at, t) > UNTOUCHED_H).length;
    stuck = p.prs.map((pr) => ({ pr, why: stuckReason(pr, t) })).filter((s) => s.why);
    parts.push(`${p.prs.length} open PRs`, `${untouched} untouched >${UNTOUCHED_H}h`, `${stuck.length} stuck`);
  }
  const procs = Object.entries(p.processes || {}).map(([role, state]) => `${role} ${state}`);
  if (procs.length) parts.push(procs.join(", "));
  parts.push(p.pm_log_error ? `pm log ${unknown(p.pm_log_error)}` : `pm log: ${p.pm_log ?? "(empty)"}`);
  return { line: `${p.name}: ${parts.join(" · ")}`, stuck };
}

/** The whole report: waste lines first, the sweep line, then each project. */
export function report(snapshot, last, actions, t) {
  const projects = (snapshot?.projects || []).map((p) => ({ name: p.name, repo: p.repo, ...projectReport(p, t) }));
  const lines = [...wasteLines(actions, t), sweepLine(last, snapshot?.interval_min ?? 10, t), ...projects.map((p) => p.line)];
  const stuck = projects.flatMap((p) => p.stuck.map((s) => ({ repo: p.repo, number: s.pr.number, why: s.why })));
  return { lines, stuck, repeats: repeatLines(actions, t) };
}

/** `--name value` pairs and bare words; a flag with no value is true. */
export function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") || argv[i + 1] === undefined ? true : argv[++i];
    else out._.push(argv[i]);
  }
  return out;
}

function main(argv) {
  const a = args(argv);
  const dir = stateDir();
  const cmd = a._[0];
  if (cmd === "check") {
    const out = report(readJson(join(dir, "snapshot.json")), readJson(join(dir, "last-sweep.json")), readActions(dir), now());
    console.log(a.json ? JSON.stringify(out) : out.lines.join("\n"));
    return out.stuck.length || out.repeats.length ? 1 : 0;
  }
  if (cmd === "waste") {
    const lines = repeatLines(readActions(dir), now());
    console.log(lines.length ? lines.join("\n") : `waste: no action repeated on one PR in ${WASTE_WINDOW_H}h`);
    return lines.length ? 1 : 0;
  }
  if (cmd === "record" && a.repo && a.pr && a.action) {
    appendAction({ repo: a.repo, pr: Number(a.pr), action: a.action, head: a.head || null, outcome: a.outcome || null }, dir);
    return 0;
  }
  if (cmd === "fix-gate" && a.repo && a.pr && a.head) {
    console.log(fixGate(readActions(dir), a.repo, a.pr, a.head));
    return 0;
  }
  console.error("Usage: health.mjs check [--json] | waste | record --repo R --pr N --action A [--head SHA] [--outcome O] | fix-gate --repo R --pr N --head SHA");
  return 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
