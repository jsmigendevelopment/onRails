#!/usr/bin/env node
// Reload at every boundary (#2415, which ships #1426's refresh). At start, resume, /clear, after a compaction and when
// the job type changes, a session prints this before its first status claim or dependent write:
//   node .agents/skills/ask/scripts/reload.mjs [--role any|planner|builder|reviewer|coordinator] [--issue <n>]
//       [--max-bytes <n>]          the role's rules digest and hash, the decisions for the task, and the open rows
//   node reload.mjs verify <hash> [--role <role>]     exit 0 when the hash is the current rules' hash, 1 when not
// The issue defaults to the branch's (feat/<n>-…). It reads local files and git only: it writes nothing, changes no
// presence, clears no ping and makes no network call. The session-start hook runs it after a resume, a /clear or a
// compaction; the root AGENTS.md line is the main path. The rules count as loaded only when the begin and the end
// line both show with the same hash: a cut preview has no end line, and then the session inspects and doesn't write.
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { currentIssue, governing, quote, ROLES, rulesDigest } from "./reload-rules.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const OWN_ROOT = resolve(HERE, "..", "..", "..", "..");
const LEDGER = join(HERE, "..", "..", "coordinate", "scripts", "ledger.mjs");
const STOP = join(HERE, "..", "..", "coordinate", "scripts", "stop-switch.mjs");
const MAX_ROWS = 8;
const MAX_DECISIONS = 6;

const begin = (d) => `=== onRails reload · rules ${d.role} v${d.hash} · begin ===`;
const end = (d) => `=== end of rules ${d.role} v${d.hash} · loaded whole ===`;
const utc = (ms) => (Number.isFinite(ms) ? `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC` : "no time");

/** The launch ledger's open rows, read with its own `list --json`, which only reads. */
function ledgerRows(root) {
  if (!existsSync(LEDGER)) return { note: "launch ledger: not in this checkout" };
  const r = spawnSync(process.execPath, [LEDGER, "list", "--json"], {
    cwd: root, encoding: "utf8", timeout: 8000, env: { ...process.env, CLAUDE_PROJECT_DIR: root }, stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    if (r.status !== 0) throw new Error();
    return { rows: JSON.parse(r.stdout) };
  } catch {
    return { note: "launch ledger: can't be read now, so its rows are unknown, not closed" };
  }
}

/** A stop or a pause in force: the stop switch and this checkout's paused processes. */
async function holds(root) {
  const out = [];
  try {
    const { check } = await import(new URL(`file://${STOP}`).href);
    const at = check(root);
    if (at.stopped) out.push(`- STOP in force${at.kind === "unreadable" ? " (the switch can't be read, so it fails closed)" : ""}: ${quote(at.reason)}`);
  } catch {
    out.push("- stop switch: can't be read, so treat the loop as stopped");
  }
  try {
    const { registries, registryPath, load } = await import("./procs-store.mjs");
    const { realSys } = await import("./procs-sys.mjs");
    const sys = realSys();
    // This checkout's registry only: the home index also lists every other repo's.
    const own = registryPath(sys, root);
    const paused = registries(sys, root).filter((p) => p === own).flatMap((p) => load(p)).filter((r) => r.state === "paused");
    if (paused.length) {
      const until = paused.map((r) => Date.parse(r.pausedUntil)).filter(Number.isFinite).sort((a, b) => b - a)[0];
      out.push(`- PAUSE in force: ${paused.length} process(es) paused until ${utc(until)}. Resume only on the person's word.`);
    }
  } catch {
    out.push("- pause: the process registry can't be read, so a pause may be in force");
  }
  return out;
}

const rowLine = (r) => {
  if (r.status === "damaged") return `- damaged · ${quote(r.id)} · can't be read, so it stays open`;
  const attempt = r.attempt ? ` · attempt ${r.attempt.generation} ${quote(r.attempt.status)}` : "";
  return `- ${quote(r.id)} · next: ${quote(r.owner ?? "coordinator")} · check by ${utc(Date.parse(r.check_by))}${attempt} · ${quote(r.job)}`;
};

/** The read-only refresh (#1426): stops and pauses first, then open rows by check-by, capped, with a count of the rest. */
export async function openWork(root) {
  const lines = await holds(root);
  const { rows, note } = ledgerRows(root);
  if (note) return [...lines, `- ${note}`];
  const sorted = [...rows].sort((a, b) => (Date.parse(a.check_by) || 0) - (Date.parse(b.check_by) || 0));
  const shown = sorted.slice(0, MAX_ROWS);
  return [...lines, ...shown.map(rowLine), `Open rows: ${rows.length} · shown ${shown.length} · not shown ${rows.length - shown.length}`];
}

function decisionLines(root, issue) {
  if (!issue) return ["- no issue: pass --issue <n>, or work on a feat/<n>-… branch"];
  const all = governing(root, issue);
  const lines = all.slice(0, MAX_DECISIONS).map((d) => (d.replacedBy
    ? `- decision ${d.id}: replaced by decision ${d.replacedBy}. Don't follow it, even if a summary quotes it.`
    : `- decision ${d.id} @ ${d.rev}: ${quote(d.summary)}`));
  if (!all.length) lines.push("- none recorded");
  if (all.length > MAX_DECISIONS) lines.push(`- ${all.length - MAX_DECISIONS} more not shown: grep docs/decisions for #${issue}`);
  return lines;
}

/** The whole reload as text. Over maxBytes, the rules aren't cut: the text says so and carries no hash. */
export async function render({ root = OWN_ROOT, role = "any", issue = currentIssue(root), maxBytes = Infinity } = {}) {
  const d = rulesDigest(root, role);
  const text = [
    begin(d),
    "Rules, from AGENTS.md now. A rule or decision in a summary that this doesn't show is superseded:",
    ...d.lines,
    `Decisions for ${issue ? `#${issue}` : "this task"}:`,
    ...decisionLines(root, issue),
    "Open work (read-only, local):",
    ...(await openWork(root)),
    end(d),
  ].join("\n") + "\n";
  if (Buffer.byteLength(text) <= maxBytes) return text;
  return `onRails reload: the rules for ${role} don't fit in ${maxBytes} bytes, so none were printed and there is no rules hash. Inspect only: run node .agents/skills/ask/scripts/reload.mjs --role ${role} before any write.\n`;
}

/** The hash a text proves was loaded whole: begin and end lines with the same role and hash, else null. */
export function loadEvidence(text) {
  const b = String(text).match(/^=== onRails reload · rules (\w+) v([0-9a-f]{12}) · begin ===$/m);
  if (!b) return null;
  const e = text.lastIndexOf(`=== end of rules ${b[1]} v${b[2]} · loaded whole ===`);
  return e > b.index ? { role: b[1], hash: b[2] } : null;
}

function parse(argv) {
  const out = { role: "any", rest: [] };
  for (let i = 0; i < argv.length; i++) {
    if (["--role", "--issue", "--max-bytes", "--root"].includes(argv[i])) out[argv[i].slice(2).replace("-b", "B")] = argv[++i];
    else out.rest.push(argv[i]);
  }
  return out;
}

async function main(argv) {
  const { role, issue, maxBytes, root = OWN_ROOT, rest } = parse(argv);
  if (!ROLES[role] || (issue !== undefined && !/^\d+$/.test(issue)) || (maxBytes !== undefined && !/^\d+$/.test(maxBytes))) {
    console.error(`Usage: reload.mjs [--role ${Object.keys(ROLES).join("|")}] [--issue <n>] [--max-bytes <n>] | verify <hash> [--role <role>]`);
    return 2;
  }
  if (rest[0] === "verify") {
    const now = rulesDigest(root, role).hash;
    console.log(rest[1] === now ? `current: rules ${role} v${now}` : `not current: the rules for ${role} are v${now} now. Reload before any write.`);
    return rest[1] === now ? 0 : 1;
  }
  process.stdout.write(await render({ root, role, issue: issue ?? currentIssue(root), maxBytes: maxBytes ? Number(maxBytes) : Infinity }));
  return 0;
}

function isMainModule() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) process.exitCode = await main(process.argv.slice(2));
