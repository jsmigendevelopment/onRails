// Blocking waits for the process registry (procs.mjs, #1785), so a coordinator or background job waits with foreground calls
// of under 10 minutes, never a hand-written loop or a Monitor it then idles on.
//   wait <id> --for <regex> [--max <s>]    until the registered process's log has a line that matches. Exit 0 prints the line,
//                                           2 is `not yet: <last line>` (or a refusal), 3 means it exited without a match
//   quiet [--minutes <n>] [--max <s>]      until the gate's quiet rule (requireQuiet in coordinate/scripts/gate.mjs) has held
//                                           for n minutes. The streak is kept beside the registry, so the next call continues it
// Fail-closed: a wait that can't prove its match never exits 0, and a streak it can't prove starts over.
// The master copy is scripts/procs-wait.mjs in the kit; sync-skills.mjs copies it next to procs.mjs.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { Worker } from "node:worker_threads";
import { printable } from "./procs-hooks.mjs";
import { MINUTE, inspect, isId } from "./procs-records.mjs";
import { load, logFor, registries } from "./procs-store.mjs";

const MAX_S = 540; // under the shell tool's 10-minute foreground limit
const WAIT_POLL_MS = 1000;
const QUIET_POLL_MS = 15_000; // as the gate's own quiet wait polls
const QUIET_MINUTES = 10; // the gate's quiet window (#1785)
const CHUNK = 1 << 22;
const READ = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const fail = (log, message, code = 2) => (log(message), code);
const shown = (line) => printable(line, { bare: true, max: Infinity, none: "" });
const positive = (text, fallback) => (text === undefined ? fallback : /^\d+(\.\d+)?$/.test(text) && Number(text) > 0 ? Number(text) : null);

// A log file, from offset on, opened without following a link and never waiting on a FIFO. Its inode must stay the one first read.
function readLog(sys, file, offset, ino) {
  let fd;
  try {
    if ((sys.lstat ?? lstatSync)(file).isSymbolicLink()) return { why: "it is a link" };
    fd = openSync(file, READ);
  } catch (error) { return { why: error.code ?? error.message }; }
  try {
    const s = fstatSync(fd);
    if (!s.isFile()) return { why: "it isn't a file" };
    if (ino !== undefined && s.ino !== ino) return { why: "it was replaced" };
    if (s.size < offset) return { why: "it was cut short" };
    const buf = Buffer.alloc(Math.min(s.size - offset, CHUNK));
    const got = readSync(fd, buf, 0, buf.length, offset);
    return { buf: buf.subarray(0, got), ino: s.ino };
  } catch (error) { return { why: error.code ?? error.message }; } finally { closeSync(fd); }
}

// The match, in its own worker thread (procs-match.mjs). match(lines, ms) is the first line that matches, null for none, or false when
// the worker didn't answer within ms (a pattern that backtracks without end): that worker is terminated, and the next call starts
// a fresh one. close() ends it.
function matcher(pattern) {
  let worker = null;
  const match = (lines, ms) => new Promise((done) => {
    if (!lines.length) return done(null);
    worker ??= new Worker(new URL("./procs-match.mjs", import.meta.url), { workerData: pattern });
    const w = worker;
    const end = (hit) => {
      clearTimeout(timer);
      w.off("message", end).off("error", broke);
      if (hit === false) { void w.terminate(); worker = null; }
      done(hit);
    };
    const broke = () => end(false);
    const timer = setTimeout(broke, Math.max(1, Math.ceil(ms)));
    w.on("message", end).on("error", broke);
    w.postMessage(lines);
  });
  return { match, close: () => worker?.terminate() };
}

// The record for id in a registry that passed its checks, and its log, only where the registry itself puts it.
function findLog(sys, dir, id) {
  for (const path of registries(sys, dir)) {
    const rec = load(path, sys).find((r) => r.id === id);
    if (rec) return { rec, file: rec.log === join(dirname(path), "logs", `${id}.log`) ? rec.log : null };
  }
  return null;
}

// Alive unless the process list says its PID is gone or now another process: a list that can't be read never says it exited.
const exited = (sys, rec) => {
  const live = sys.info([rec.pid]);
  return Boolean(live) && !inspect([rec], live, {}, sys.now())[0].alive;
};

/** wait <id> --for <regex> [--max <s>]: 0 on a matching line, 2 when --max passes or it can't read, 3 when it exited first. */
export async function waitFor(sys, log, { dir, target, flags }) {
  if (typeof flags.for !== "string") return fail(log, "Name the line to wait for: wait <id> --for <regex> [--max <s>]");
  try { RegExp(flags.for); } catch (error) { return fail(log, `--for isn't a pattern: ${error.message}`); }
  const max = positive(flags.max, MAX_S);
  if (!max) return fail(log, "--max takes seconds, more than 0");
  if (!isId(target)) return fail(log, "Say which process: wait <id> --for <regex>, with an id from procs.mjs list");
  const found = findLog(sys, dir, target);
  if (!found) return fail(log, `No record ${target} in a registry that can be trusted.`);
  if (!found.file) return fail(log, `Not read: the log of ${target} isn't in its registry's logs folder.`);
  const matching = matcher(flags.for);
  try { return await follow(sys, log, found, target, matching, max); } finally { await matching.close(); }
}

// Reads the log as it grows, one poll a second, until a line matches, the process exits or --max passes.
async function follow(sys, log, found, target, matching, max) {
  const end = sys.now() + max * 1000, decoder = new StringDecoder("utf8");
  let offset = 0, ino, rest = "", last = "";
  for (;;) {
    const gone = exited(sys, found.rec); // before the read, so a line printed just before the exit is still read
    const got = readLog(sys, found.file, offset, ino);
    if (got.why) return fail(log, `Not read: the log of ${target} can't be read (${got.why}).`);
    ({ ino } = got);
    offset += got.buf.length;
    const lines = (rest + decoder.write(got.buf)).split("\n").map((l) => l.replace(/\r$/, ""));
    rest = lines.pop();
    if (gone && rest) lines.push(rest);
    const hit = await matching.match(lines, end - sys.now());
    if (typeof hit === "string") return log(shown(hit)), 0;
    last = [...lines, rest].filter(Boolean).at(-1) ?? last;
    const said = last ? shown(last) : "no output yet";
    if (gone) return fail(log, `exited without a match: ${said}`, 3);
    if (hit === false || sys.now() >= end) return fail(log, `not yet: ${said}`);
    await sys.sleep(Math.min(WAIT_POLL_MS, end - sys.now()));
  }
}

// The gate's quiet rule, from the coordinate skill beside this one: the ask skill's copy, the kit's CLI and its scripts.
async function gateRule() {
  const urls = ["../../coordinate/scripts/gate.mjs", "../../.agents/skills/coordinate/scripts/gate.mjs", "../.agents/skills/coordinate/scripts/gate.mjs"]
    .map((p) => new URL(p, import.meta.url));
  const url = urls.find((u) => existsSync(u));
  return url ? (await import(url.href)).requireQuiet : null;
}

// One check of the rule: null when no other loop job runs, else why not. Any throw (busy, or a process list it can't read) is not quiet.
async function busyWhy(requireQuiet, rows) {
  try { await requireQuiet({ rows, seconds: 0 }); return null; } catch (error) { return error.message || "not quiet"; }
}

// An owner-only file in the registry's logs folder, read without following a link: null when it is anything else.
function readPrivate(sys, file) {
  const got = readLog(sys, file, 0);
  if (got.why) return null;
  const s = (sys.lstat ?? lstatSync)(file);
  return (sys.uid === null || s.uid === sys.uid) && (sys.platform === "win32" || !(s.mode & 0o077)) ? got.buf : null;
}

function writePrivate(file, data) {
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  rmSync(tmp, { force: true });
  writeFileSync(tmp, data, { flag: "wx", mode: 0o600 });
  renameSync(tmp, file); // replaces the name itself, even a link planted there
}

// The streak's file and its key, beside the registry's logs. Only quiet writes the key, so an entry it can prove is quiet's own.
function streakStore(sys, path) {
  const dir = dirname(logFor(sys, path, "quiet")); // the logs folder, checked and made ready the way every log is
  const file = join(dir, "quiet-streak.json"), keyFile = join(dir, "quiet-streak.key");
  let key = readPrivate(sys, keyFile);
  if (key?.length !== 32) writePrivate(keyFile, (key = randomBytes(32)));
  const mac = (e) => createHmac("sha256", key).update(JSON.stringify([e.who, e.since, e.checked])).digest("hex");
  const entries = () => {
    try { const list = JSON.parse(readPrivate(sys, file)?.toString("utf8") ?? "{}").entries; return Array.isArray(list) ? list : []; } catch { return []; }
  };
  const proven = (e) => /^[0-9a-f]{64}$/.test(e?.mac) && timingSafeEqual(Buffer.from(e.mac, "hex"), Buffer.from(mac(e), "hex"));
  return {
    get: (who) => entries().find((e) => e?.who === who && proven(e)) ?? null,
    put(who, entry, now) {
      const kept = entries().filter((e) => e?.who !== who && Number(e?.checked) > now - 60 * MINUTE);
      const mine = entry && who ? [{ who, ...entry, mac: mac({ who, ...entry }) }] : [];
      writePrivate(file, JSON.stringify({ version: 1, entries: [...kept, ...mine] }) + "\n");
    },
  };
}

// The streak of this caller to continue: proven, its own, and last checked no longer ago than this call's --max plus a minute.
function resumed(store, who, now, max) {
  const e = who ? store.get(who) : null;
  const ok = e && Number.isFinite(e.since) && Number.isFinite(e.checked) && e.since <= e.checked && e.checked <= now
    && now - e.checked <= (max + 60) * 1000;
  return ok ? e.since : null;
}

/** quiet [--minutes <n>] [--max <s>]: 0 once the gate's rule has held for n minutes, 2 when --max passes first. */
export async function quiet(sys, log, { path, me, flags, rows }) {
  const minutes = positive(flags.minutes, QUIET_MINUTES), max = positive(flags.max, MAX_S);
  if (!minutes || !max) return fail(log, "--minutes takes minutes and --max seconds, each more than 0");
  const requireQuiet = await gateRule();
  if (!requireQuiet) return fail(log, "quiet needs the coordinate skill's gate.mjs beside the ask skill: run it from the kit's .agents/skills/ask/scripts.");
  let store;
  try { store = streakStore(sys, path); } catch (error) { return fail(log, `The streak can't be kept: ${error.message}`, 1); }
  const who = me.session || me.agent ? JSON.stringify([me.session, me.agent?.pid ?? null, me.agent?.start ?? null]) : null;
  const begin = sys.now(), end = begin + max * 1000, need = minutes * MINUTE;
  let since = resumed(store, who, begin, max);
  for (;;) {
    const busy = await busyWhy(requireQuiet, rows);
    const now = sys.now();
    since = busy ? null : since ?? now;
    const done = since !== null && now - since >= need;
    store.put(who, done || since === null ? null : { since, checked: now }, now);
    if (done) return log(`quiet: no other loop job for ${minutes} minutes`), 0;
    if (now >= end) {
      return fail(log, `not yet: ${since === null ? busy : `quiet for ${Math.floor((now - since) / 1000)} of ${minutes * 60} s`}`);
    }
    await sys.sleep(Math.min(QUIET_POLL_MS, end - now));
  }
}
