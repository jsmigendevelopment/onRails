#!/usr/bin/env node
// #2391: the loop's one research launcher. Each sweep runs `sweep`: it answers a question that already has a recorded
// decision with that record and no model call, and launches up to CAP detached `run`s for the rest. A run sends the
// brief to the strongest planning model named in the personal profile ([research] planner, a list of command words
// that reads the brief on stdin), files the report as a private library entry, and posts only a public-safe answer.
// One claim file per question revision (created exclusively) means two sweeps, or two entry points, launch it once.
// Usage: node research-dispatch.mjs sweep --repo <owner/name> [--project <dir>]
//        node research-dispatch.mjs run --repo <owner/name> --issue <n> --token <t> [--project <dir>]
// Exit 0: done. 1: a question waited past the alarm, or the run failed. 2: usage, or a call without an issue number.
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DONE, LABEL, RUNNING, buildBrief, coverageGaps, plan, publicAnswer, revisionOf, settles } from "./research-answer.mjs";
import { commandFor } from "./command-for.mjs";
import { parseToml } from "./prose-toml.mjs";
import { researchFolder } from "./research-path.mjs";
import { lookup, writeReceipt } from "./research-lookup.mjs";
import { personalProfilePath, profileBytes, readLibrarySetting, readRestricted } from "./research-profile.mjs";

const USAGE = "Usage: node research-dispatch.mjs sweep --repo <owner/name> [--project <dir>] | run --repo <owner/name> --issue <n> --token <t> [--project <dir>]";
const FOOTER = "\n\n— agent post from the research dispatcher (#2391)";
const SWEEP_LOCK_MS = 5 * 60 * 1000;
const RUN_TIMEOUT_MS = 2 * 60 * 60 * 1000;

/** Where this repo's run records live, outside every checkout. */
export const stateDir = (repo, home = homedir()) => join(home, ".onrails", "research-dispatch", repo.replace("/", "__"));

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

/** Each question's latest run record, by issue number. */
export function readLocks(dir) {
  const locks = new Map();
  let names = [];
  try {
    names = readdirSync(dir);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  for (const name of names.filter((n) => /^\d+\.json$/.test(n))) locks.set(Number.parseInt(name, 10), readJson(join(dir, name)));
  return locks;
}

const writeLock = (dir, lock) => writeFileSync(join(dir, `${lock.issue}.json`), `${JSON.stringify(lock, null, 2)}\n`);

/** True when this caller made the claim for this revision; false when another sweep already has it. */
export function claim(dir, issue, revision) {
  try {
    closeSync(openSync(join(dir, `${issue}-${revision}.claim`), "wx"));
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  }
}

// One sweep plans at a time, so two sweeps can't both fill the last slot under the cap.
function sweepLock(dir, now) {
  const path = join(dir, "sweep.lock");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      closeSync(openSync(path, "wx"));
      return () => rmSync(path, { force: true });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (now - statSync(path).mtimeMs < SWEEP_LOCK_MS) return null;
      rmSync(path, { force: true }); // A sweep that died holding it.
    }
  }
  return null;
}

const comment = (gh, repo, issue, text) => gh(["-X", "POST", `repos/${repo}/issues/${issue}/comments`, "--input", "-"], JSON.stringify({ body: text + FOOTER }));
const addLabel = (gh, repo, issue, label) => gh(["-X", "POST", `repos/${repo}/issues/${issue}/labels`, "--input", "-"], JSON.stringify({ labels: [label] }));
function dropLabel(gh, repo, issue, label) {
  try {
    gh(["-X", "DELETE", `repos/${repo}/issues/${issue}/labels/${encodeURIComponent(label)}`]);
  } catch (error) {
    if (!/not found|404/i.test(error.message)) throw error; // Already off.
  }
}

/** One sweep over trusted questions: { lines, code }. deps: repo, project, dir, issues, gh, launch(issue, token), now. */
export function sweep({ repo, project, dir, issues, gh, launch, now }) {
  mkdirSync(dir, { recursive: true });
  const release = sweepLock(dir, now);
  if (!release) return { lines: ["another sweep is dispatching: nothing launched"], code: 0 };
  try {
    const todo = plan({ issues, locks: readLocks(dir), project, now });
    const lines = [];
    const at = new Date(now).toISOString();
    for (const { issue, revision, decision } of todo.cite) {
      if (!claim(dir, issue, revision)) continue;
      comment(gh, repo, issue, `Recorded decision ${decision} already answers this question: \`docs/decisions/${decision}.md\`. No model run.`);
      addLabel(gh, repo, issue, DONE);
      writeLock(dir, { issue, revision, status: "done", started: at, finished: at, decision });
      lines.push(`cite #${issue} decision ${decision}`);
    }
    for (const { issue, revision } of todo.launch) {
      if (!claim(dir, issue, revision)) { lines.push(`skip #${issue}: another sweep launched it`); continue; }
      const token = randomUUID();
      writeLock(dir, { issue, revision, status: "running", started: at, token });
      addLabel(gh, repo, issue, RUNNING);
      launch(issue, token);
      lines.push(`launch #${issue} revision ${revision}`);
    }
    for (const { issue, minutes } of todo.alarms) lines.push(`ALARM #${issue} has waited ${minutes} min with no research run`);
    return { lines, code: todo.alarms.length ? 1 : 0 };
  } finally {
    release();
  }
}

/** The private library entry for one report; returns its reference. */
export function capture({ folder, issue, revision, brief, report, started, finished }) {
  const ref = `cto-${issue}-${revision}`;
  const entry = join(folder, ref);
  mkdirSync(entry);
  writeFileSync(join(entry, "BRIEF.md"), brief, { flag: "wx" });
  writeFileSync(join(entry, "REPORT.md"), report, { flag: "wx" });
  const role = { role: "author", model: "unknown", effort: "unknown", harness: "research-dispatch.mjs (#2391), unattended", started, finished, brief: "BRIEF.md" };
  writeFileSync(join(entry, "provenance.json"), `${JSON.stringify({ schema: "research-provenance/1", dossier: "REPORT.md", stores: ["desk"], roles: [role] }, null, 2)}\n`, { flag: "wx" });
  return ref;
}

/**
 * One detached run for one question. deps: repo, project, dir, issue, token, gh, readIssue(), lookup(question) →
 * { state, ref, receipt, why, revision, coverage, matches }, mainSha(), runModel(brief),
 * libraryFolder(), restricted, now(). Returns { lines, code }.
 */
export function runOne(deps) {
  const { repo, dir, issue, token, gh, now } = deps;
  const lock = readLocks(dir).get(issue);
  if (!lock || lock.status !== "running" || lock.token !== token) return { lines: [`#${issue}: no running claim for this token, nothing done`], code: 2 };
  const started = new Date(now()).toISOString();
  const fail = (why) => {
    comment(gh, repo, issue, `The research run stopped: ${why}. The \`${RUNNING}\` label is released; edit the question to run it again.`);
    dropLabel(gh, repo, issue, RUNNING);
    writeLock(dir, { ...lock, status: "failed", finished: new Date(now()).toISOString(), why });
    return { lines: [`#${issue} failed: ${why}`], code: 1 };
  };
  try {
    const question = deps.readIssue();
    if (!question) return fail("the question's text could not be verified as trusted");
    if (revisionOf(question) !== lock.revision) return fail("the question was edited after launch");
    // #2068: no model run without a lookup receipt, and none when the library already answers the question.
    const looked = deps.lookup(question);
    if (!looked?.receipt) return fail("no lookup receipt: the research library was not searched first");
    // #3208: a draft lead or incomplete coverage keeps the question open; its gaps go to the private brief only.
    const gaps = coverageGaps(looked, repo);
    if (settles(looked, repo)) {
      comment(gh, repo, issue, `The research library already answers this question. Library reference: \`${looked.ref}\` (private record). No model run.`);
      dropLabel(gh, repo, issue, RUNNING);
      addLabel(gh, repo, issue, DONE);
      writeLock(dir, { ...lock, status: "done", finished: new Date(now()).toISOString(), ref: looked.ref, kind: "library" });
      return { lines: [`#${issue} library: ${looked.ref}`], code: 0 };
    }
    const mainSha = deps.mainSha();
    const brief = buildBrief({ issue: question, repo, mainSha, gaps });
    const report = (deps.runModel(brief) ?? "").trim();
    if (!report) return fail("the model returned an empty report");
    const library = deps.libraryFolder();
    if (!library.folder) return fail("the private research library isn't set up on this machine");
    const ref = capture({ folder: library.folder, issue, revision: lock.revision, brief, report, started, finished: new Date(now()).toISOString() });
    const answer = publicAnswer({ report, mainSha, restricted: deps.restricted, ref });
    comment(gh, repo, issue, answer.text);
    dropLabel(gh, repo, issue, RUNNING);
    addLabel(gh, repo, issue, DONE);
    writeLock(dir, { ...lock, status: "done", finished: new Date(now()).toISOString(), ref, kind: answer.kind, gaps: gaps.length });
    return { lines: [`#${issue} ${answer.kind}: ${ref}`], code: 0 };
  } catch (error) {
    return fail(String(error.message).split("\n")[0].slice(0, 200));
  }
}

// `gh api` by its full path on PATH, never a copy in the checkout. Its text; throws with gh's own last line.
function ghApi(args, input) {
  const how = commandFor("gh", ["api", ...args]);
  if (how.why) throw new Error(how.why);
  try {
    return execFileSync(how.file, how.args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"], env: how.env, windowsVerbatimArguments: how.verbatim, timeout: 60000, maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    throw new Error(String(error.stderr || error.message).trim().split("\n").at(-1));
  }
}

/** [research] planner from the personal profile: the command words that run the strongest planning model. */
export function readPlanner(home) {
  const read = profileBytes(personalProfilePath(home));
  const words = read.bytes ? parseToml(read.bytes.toString("utf8")).research?.planner : undefined;
  return Array.isArray(words) && words.length && words.every((w) => typeof w === "string" && w) ? words : null;
}

function runModel(words, brief, cwd) {
  const how = commandFor(words[0], words.slice(1), { cwd });
  if (how.why) throw new Error(how.why);
  return execFileSync(how.file, how.args, { cwd, encoding: "utf8", input: brief, env: how.env, windowsVerbatimArguments: how.verbatim, timeout: RUN_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] });
}

function mainSha(project) {
  const how = commandFor("git", ["rev-parse", "--verify", "origin/main^{commit}"], { cwd: project });
  if (how.why) return null;
  try {
    return execFileSync(how.file, how.args, { cwd: project, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: how.env }).trim() || null;
  } catch {
    return null; // Unreadable main: the answer goes out unverified, with no recommendation.
  }
}

function parse(argv) {
  const [command, ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!/^--(repo|issue|token|project)$/.test(rest[i]) || rest[i + 1] === undefined) return null;
    opts[rest[i].slice(2)] = rest[i + 1];
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(opts.repo ?? "")) return null;
  if (command === "sweep" && !opts.issue && !opts.token) return { command, ...opts };
  if (command === "run" && /^[1-9]\d*$/.test(opts.issue ?? "") && opts.token) return { command, ...opts, issue: Number(opts.issue) };
  return null;
}

async function trustedQuestions(repo, project) {
  const { repoTrust, verifiedRecords } = await import("../../ask/scripts/github-records.mjs");
  const trust = repoTrust(repo, (path) => ghApi([path]), project);
  return (records) => [...verifiedRecords(records, trust, repo)];
}

async function main(argv) {
  const args = parse(argv);
  if (!args) return console.error(USAGE), 2;
  const project = resolve(args.project ?? ".");
  const dir = stateDir(args.repo);
  const gh = (a, input) => ghApi(a, input);
  const verify = await trustedQuestions(args.repo, project);
  if (args.command === "sweep") {
    const all = JSON.parse(ghApi(["-X", "GET", `repos/${args.repo}/issues`, "-f", `labels=${LABEL}`, "-f", "state=open", "-f", "per_page=100"]));
    const self = realpathSync(fileURLToPath(import.meta.url));
    const launch = (issue, token) => {
      const log = openSync(join(dir, `${issue}.log`), "a");
      spawn(process.execPath, [self, "run", "--repo", args.repo, "--issue", String(issue), "--token", token, "--project", project], { cwd: project, detached: true, stdio: ["ignore", log, log] }).unref();
      closeSync(log);
    };
    const trusted = verify(all);
    const out = sweep({ repo: args.repo, project, dir, issues: trusted, gh, launch, now: Date.now() });
    for (const issue of all.filter((i) => !trusted.includes(i))) console.log(`skip #${issue.number}: its text isn't verified as trusted`);
    for (const line of out.lines) console.log(line);
    return out.code;
  }
  const words = readPlanner();
  const out = runOne({
    repo: args.repo, project, dir, issue: args.issue, token: args.token, gh, now: Date.now,
    readIssue: () => verify([JSON.parse(ghApi([`repos/${args.repo}/issues/${args.issue}`]))])[0] ?? null,
    mainSha: () => mainSha(project),
    lookup: (question) => {
      const library = readLibrarySetting({ projectDir: project }).library_path || undefined;
      const result = lookup({ question: question.title, library });
      const receipt = writeReceipt(result, { question: question.title, task: `${args.repo}#${args.issue}`, role: "research-dispatch" });
      return { state: result.state, ref: receipt.chosen, receipt, why: result.why, revision: result.revision, coverage: result.coverage,
        matches: result.matches.map((m) => m.entry) };
    },
    runModel: (brief) => {
      if (!words) throw new Error("[research] planner is not set in the personal profile");
      return runModel(words, brief, project);
    },
    libraryFolder: () => researchFolder(project),
    restricted: readRestricted({ projectDir: project }),
  });
  for (const line of out.lines) console.log(line);
  return out.code;
}

/** True when node started this file, also through a symlink (as in research-library.mjs, #506). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = await main(process.argv.slice(2));
