#!/usr/bin/env node
// The machine budget (#843): the loop checks free RAM before it starts a builder, a reviewer or a browser, and reports what is
// left running. The budget is the [machine] table of docs/profile.toml (min_free_ram_gb, max_parallel_previews), else the home
// profile's, else 4 GB and 2. A 0 turns that limit off. Run it from anywhere in the project: it reads the repo's docs/profile.toml.
//   node machine.mjs check [--kind builder|reviewer|browser] [--running <n>] [--yes] [--json]
//        Under min_free_ram_gb it runs `procs.mjs stop worktrees` and `stop stale`, reads the RAM again, and if it is still under
//        prints "wait" (or "run fewer", when --running says something of ours is running) and exits 1: start nothing. A reviewer
//        or a browser also waits when --running (how many of them are in flight) has reached max_parallel_previews. Without
//        --running a reviewer or a browser counts the preview servers in the registry itself (#849): the live records whose
//        command names a port of the review pool. Where it can't read the registry it says wait, and --running says the number.
//        --yes goes to the worktree sweep (On Full). Without it the sweep lists what it found and stops nothing.
//   node machine.mjs report      free RAM next to the budget, `procs.mjs list`, and `procs.mjs stop worktrees` (it only lists):
//        what /back, the end of /afk and the retro say. A leftover is a retro finding.
//   node machine.mjs port       a free port from the review pool, `review_ports` in [machine] (default 4211-4254), which a reviewer starts its
//        preview on through `procs.mjs start --why ... -- <command> --port <port>`, and stops in the same step that took its screenshots.
// Exit 0: go ahead, a port, or the report. 1: wait, or run fewer. 2: a bad flag. No dependencies.
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { machineLines } from "./preflight-output.mjs";
import { main as procs } from "./procs.mjs";
import { survey } from "./procs-records.mjs";
import { readBudget, unreadable } from "./procs-store.mjs";
import { floorGb, freeRamGb, realSys } from "./procs-sys.mjs";

const PROCS = "node .agents/skills/ask/scripts/procs.mjs";
const KINDS = ["builder", "reviewer", "browser"];
const USAGE = "Usage: machine.mjs check [--kind builder|reviewer|browser] [--running <n>] [--yes] [--json] | report | port";
// Free RAM is cut down to one decimal, never rounded up, so 3.96 GB free is not printed as "4.0 GB free, the budget is 4.0 GB" while it says wait.
// The budget is printed as it was set: one decimal at least, and two when it has two (3.95).
const freeText = (n) => `${floorGb(n).toFixed(1)} GB`;
const budgetText = (n) => `${Math.abs(n * 10 - Math.round(n * 10)) < 1e-9 ? n.toFixed(1) : String(n)} GB`;

// The ports a command line names: `--port 4220`, `--port=4220` or `-p 4220`.
const portsOf = (command) => [...String(command ?? "").matchAll(/(?:^|\s)(?:--port|-p)(?:=|\s+)(\d{2,5})(?=\s|$)/g)].map((m) => Number(m[1]));

/**
 * The preview servers the registry holds alive (#849): records that are no watcher, whose command names a port of the review
 * pool ("from-to"), which is where a reviewer starts its preview (`qa` step 1). { count, stale } (stale: owner gone or past
 * its time, still running), or null when the process list can't be read or a registry can't be trusted or is broken (#854):
 * that one reads as no records, so counting on would go ahead on a zero it never saw. sys and dir are for tests.
 */
export function countPreviews(pool, { sys = realSys(), dir = process.cwd() } = {}) {
  if (unreadable(sys, dir).length) return null;
  const seen = survey(sys, dir, { session: null, agent: null });
  if (!seen) return null;
  const [from, to] = pool.split("-").map(Number);
  const previews = seen.filter((r) => r.kind !== "watcher" && portsOf(r.command).some((p) => p >= from && p <= to));
  return { count: previews.length, stale: previews.filter((r) => r.stale).length };
}

/**
 * The verdict for starting one more `kind`: { go, say, running } and the lines the sweep printed (ran). sweep(argv) runs procs.mjs
 * and returns its lines. running is how many reviewers and browser checks are in flight; left out, a reviewer or a browser asks
 * count(pool) for the previews in the registry (a builder starts no preview, so it counts none), and when that can't tell it waits.
 */
export async function check({ budget, free, kind = "builder", running, count, yes = false, sweep }) {
  const min = budget.min_free_ram_gb, max = budget.max_parallel_previews, ran = [];
  let stale = 0;
  if (running === undefined && kind !== "builder" && count) {
    const counted = count(budget.review_ports);
    if (!counted) return { go: false, say: `wait: can't read the process registry here, so the previews running can't be counted. Start no ${kind} now, or say how many run with --running <n>.`, ran, running: null };
    ({ count: running, stale } = counted);
  }
  running ??= 0;
  let now = free();
  if (min > 0 && now < min) {
    for (const argv of [["stop", "worktrees", ...(yes ? ["--yes"] : [])], ["stop", "stale"]]) ran.push(...await sweep(argv));
    now = free();
  }
  const room = `${freeText(now)} free, the budget is ${budgetText(min)} (${budget.from})`;
  if (min > 0 && now < min) {
    const verb = running > 0 ? "run fewer" : "wait";
    const why = running > 0 ? `${running} running: let one finish first` : "check again in a few minutes";
    return { go: false, say: `${verb}: ${room}. Start no ${kind} now (${why}).`, ran, running };
  }
  if (kind !== "builder" && max > 0 && running >= max) {
    const clear = stale ? ` ${stale} of them ${stale === 1 ? "is" : "are"} stale: \`${PROCS} stop stale\` clears ${stale === 1 ? "it" : "them"}.` : "";
    return { go: false, say: `wait: ${running} reviewers or browser checks are running, and max_parallel_previews is ${max} (${budget.from}). Start the next when one ends.${clear}`, ran, running };
  }
  return { go: true, say: `ok: ${room}. A ${kind} can start.`, ran, running };
}

// Whether nothing listens on the port: it binds 127.0.0.1 for a moment.
const isFree = (port) => new Promise((done) => {
  const server = createServer();
  server.once("error", () => done(false));
  server.listen(port, "127.0.0.1", () => server.close(() => done(true)));
});

/** The first free port of a pool "from-to", counting up from a random one (start, 0 to 1), so two reviewers starting together seldom ask for the same. null: none is free. */
export async function pickPort(pool, { free = isFree, start = Math.random() } = {}) {
  const [from, to] = pool.split("-").map(Number), size = to - from + 1, offset = Math.floor(start * size);
  for (let i = 0; i < size; i++) {
    const port = from + ((offset + i) % size);
    if (await free(port)) return port;
  }
  return null;
}

// procs.mjs, run in this process, as its lines.
async function viaProcs(argv) {
  const lines = [];
  await procs(argv, { log: (l) => lines.push(l), err: (l) => lines.push(l) });
  return lines;
}

/** What /back, /afk and the retro say: free RAM and the budget, what is registered, and what runs in the worktrees. */
export async function report({ budget, free, sweep }) {
  const now = free(), listed = await sweep(["list"]), swept = await sweep(["stop", "worktrees"]);
  const machine = { ...budget, free: floorGb(now), below: budget.min_free_ram_gb > 0 && now < budget.min_free_ram_gb };
  const count = (lines, pattern) => Number(lines.map((l) => pattern.exec(l)?.[1]).find(Boolean) ?? 0);
  const left = count(listed, /\((\d+)\):$/) + count(swept, /^Running in .*\((\d+)\):$/);
  const verdict = left ? `Leftovers: ${left}. Each one is a retro finding. Clear them: \`${PROCS} stop stale\`, then \`${PROCS} stop worktrees\` (add --yes on Full; below Full the person says yes first).`
    : "Leftovers: none.";
  return [...machineLines(machine).slice(1), ...listed, ...swept, verdict];
}

/** Runs one command. deps is for tests: budget, free() and sweep(argv). Returns the exit code. */
export async function main(argv, { log = console.log, ...deps } = {}) {
  const [cmd, ...rest] = argv, flags = {};
  for (let i = 0; i < rest.length; i++) {
    if (["--kind", "--running"].includes(rest[i]) && rest[i + 1] !== undefined) flags[rest[i].slice(2)] = rest[++i];
    else if (["--yes", "--json"].includes(rest[i])) flags[rest[i].slice(2)] = true;
    else return log(`Unknown option: ${rest[i]}\n${USAGE}`), 2;
  }
  const running = flags.running === undefined ? undefined : Number(flags.running);
  if (!["check", "report", "port"].includes(cmd) || (flags.kind !== undefined && !KINDS.includes(flags.kind)) || !(running === undefined || (Number.isInteger(running) && running >= 0))) return log(USAGE), 2;
  const all = { budget: readBudget(process.cwd()), free: () => freeRamGb(), sweep: viaProcs, count: countPreviews, ...deps };
  if (cmd === "port") {
    const port = await (deps.pick ?? pickPort)(all.budget.review_ports);
    return log(port ? String(port) : `wait: no port is free in the review pool ${all.budget.review_ports} (review_ports, ${all.budget.from}). Start no preview now.`), port ? 0 : 1;
  }
  if (cmd === "report") return (await report(all)).forEach((l) => log(l)), 0;
  const { go, say, ran, running: counted } = await check({ ...all, kind: flags.kind, running, yes: flags.yes });
  if (flags.json) return log(JSON.stringify({ go, say, ran, running: counted, budget: all.budget, freeGb: floorGb(all.free()) }, null, 2)), go ? 0 : 1;
  for (const l of [...ran, say]) log(l);
  return go ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
