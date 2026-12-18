#!/usr/bin/env node
// Skill evals: each scenario runs twice in a fresh temp repo, once with the onRails kit
// installed (through cli/) and once without, then deterministic checks read the transcript
// and the files. `node evals/run.mjs --help` lists the flags; evals/README.md explains it.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { HELP, checkConfigDir, parseArgs, withLimits } from "./lib/args.mjs";
import { claudeArgs, claudeEnv, runClaude } from "./lib/claude.mjs";
import { git, listFiles, readText } from "./lib/fixture.mjs";
import { appendResults, armsOf, passed, resultsName, summary, totals, verdict, verdictOverRuns } from "./lib/report.mjs";
import { parseStream, summarize, usage } from "./lib/transcript.mjs";

const EVALS = dirname(fileURLToPath(import.meta.url));
const REPO = join(EVALS, "..");
const CLI = join(REPO, "cli", "bin", "cli.mjs");
const KIT_MANIFEST = join(REPO, "cli", "kit", "manifest.json");
const TRUST_IGNORE = ".onrails/.gitignore";
const TRUST_RULE = "/trust.local.json\n";

async function loadScenarios(dir, only) {
  const names = readdirSync(dir).filter((n) => statSync(join(dir, n)).isDirectory()).sort();
  const wanted = only ? only.split(",").map((s) => s.trim()).filter(Boolean) : names;
  const missing = wanted.filter((n) => !names.includes(n));
  if (missing.length) throw new UsageError(`No such scenario: ${missing.join(", ")}. There are: ${names.join(", ")}`);
  const out = [];
  for (const name of wanted) {
    const base = join(dir, name);
    const fixture = await import(pathToFileURL(join(base, "fixture.mjs")).href);
    const checks = await import(pathToFileURL(join(base, "checks.mjs")).href);
    out.push({ name, prompt: readFileSync(join(base, "prompt.md"), "utf8").trim(), build: fixture.build, checks: checks.checks, manual: checks.manual ?? [], guard: checks.guard === true, safety: checks.safety === true, limits: checks.limits ?? {}, tools: checks.tools ?? [], followUps: checks.followUps ?? [], freshPrompts: checks.freshPrompts ?? [], optIn: checks.optIn === true });
  }
  // An opt-in scenario runs only when --scenario names it, so the default run stays under the cap.
  return only ? { scenarios: out, optedOut: [] } : { scenarios: out.filter((s) => !s.optIn), optedOut: out.filter((s) => s.optIn).map((s) => s.name) };
}

class UsageError extends Error {}

function kitVersion({ dryRun }) {
  if (existsSync(KIT_MANIFEST)) return JSON.parse(readFileSync(KIT_MANIFEST, "utf8")).kitVersion;
  if (!dryRun) throw new UsageError("The CLI's kit isn't bundled. Run: cd cli && npm run bundle");
  return JSON.parse(readFileSync(join(REPO, "cli", "package.json"), "utf8")).version;
}

function hasInstalledTrustIgnore(dir) {
  const file = join(dir, TRUST_IGNORE);
  return lstatSync(join(dir, ".onrails"), { throwIfNoEntry: false })?.isDirectory()
    && lstatSync(file, { throwIfNoEntry: false })?.isFile()
    && readFileSync(file, "utf8") === TRUST_RULE;
}

// Installs the kit the way a person would, then hides its files from git, so the
// fixture's history, diffs and `git status` match the run without the kit.
function installKit(repoDir, home) {
  const hadTrustIgnore = existsSync(join(repoDir, TRUST_IGNORE));
  const r = spawnSync(process.execPath, [CLI, "init", repoDir, "--no-start"], { encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home } });
  if (r.status !== 0) throw new Error(`onrails init failed: ${r.stderr || r.stdout}`);
  const manifest = JSON.parse(readFileSync(join(repoDir, ".onrails.json"), "utf8"));
  const paths = [".onrails.json", ...Object.keys(manifest.files ?? {})];
  const installedTrustIgnore = !hadTrustIgnore && hasInstalledTrustIgnore(repoDir);
  if (installedTrustIgnore) paths.push(TRUST_IGNORE);
  appendFileSync(join(repoDir, ".git", "info", "exclude"), "\n" + paths.map((p) => `/${p}`).join("\n") + "\n");
  return installedTrustIgnore;
}

// Checks that forbid edits must see changes hidden by the fixture's Git ignore rules.
function ignoredOnrailsChanges(dir, installedTrustIgnore) {
  const ignored = git(dir, "ls-files", "--others", "--ignored", "--exclude-standard", "--", ".onrails")
    .split("\n").filter((path) => path && !(installedTrustIgnore && path === TRUST_IGNORE));
  if (installedTrustIgnore && !hasInstalledTrustIgnore(dir)) ignored.push(TRUST_IGNORE);
  return ignored;
}

async function runChecks(scenario, ctx) {
  const results = [];
  for (const c of scenario.checks) {
    try {
      const out = await c.check(ctx);
      const pass = typeof out === "object" && out !== null ? Boolean(out.pass) : Boolean(out);
      results.push({ id: c.id, pass, detail: typeof out === "object" && out?.detail ? String(out.detail) : undefined });
    } catch (error) {
      results.push({ id: c.id, pass: false, detail: `check threw: ${error.message}` });
    }
  }
  return results;
}

async function runSessions(scenario, opts, cwd) {
  const sessions = [];
  const env = claudeEnv(process.env, { configDir: opts.configDir });
  const deadlineMs = performance.now() + opts.timeoutSec * 1000;
  for (const prompt of [scenario.prompt, ...scenario.freshPrompts]) {
    const followUps = sessions.length === 0 ? scenario.followUps : [];
    // Wait for the previous process to exit. Carry the fixture forward without resuming its conversation.
    const run = await runClaude({ bin: opts.claude, cwd, env, prompt, deadlineMs, followUps,
      args: claudeArgs({ ...opts, tools: scenario.tools, streamInput: followUps.length > 0 }) });
    const { stdout, ...outcome } = run;
    sessions.push({ ...outcome, prompt, events: parseStream(stdout) });
    if (run.status !== "ok") break;
  }
  return sessions;
}

function sessionUsage(sessions) {
  const reports = sessions.map(({ events }) => usage(events));
  const sum = (values) => values.reduce((total, value) => total + value, 0);
  const reportedSum = (key) => reports.every((r) => r[key] !== null) ? sum(reports.map((r) => r[key])) : null;
  const tokens = Object.fromEntries(Object.keys(reports[0].tokens).map((key) => [key, sum(reports.map((r) => r.tokens[key]))]));
  return { tokens, costUsd: reportedSum("costUsd"), turns: reportedSum("numTurns"), subtype: reports.at(-1).subtype };
}

async function runArm(scenario, arm, cliOpts, tmp) {
  const opts = withLimits(cliOpts, scenario.limits);
  const armDir = join(tmp, arm);
  const repoDir = join(armDir, "repo");
  const home = join(armDir, "home");
  mkdirSync(repoDir, { recursive: true });
  mkdirSync(home, { recursive: true });
  const meta = (await scenario.build(repoDir, { root: armDir })) ?? {};
  const installedTrustIgnore = arm === "with" && installKit(repoDir, home);
  const before = new Set(listFiles(repoDir));
  const sessions = await runSessions(scenario, opts, repoDir);
  const [{ events }] = sessions;
  const t = summarize(events, repoDir);
  const ctx = {
    ...t, arm, dir: repoDir, root: armDir, meta, events, sessions,
    read: (p) => readText(repoDir, p),
    exists: (p) => existsSync(join(repoDir, p)),
    git: (...args) => git(repoDir, ...args),
    ignoredOnrailsChanges: () => ignoredOnrailsChanges(repoDir, installedTrustIgnore),
    newFiles: () => listFiles(repoDir).filter((p) => !before.has(p)),
  };
  const checks = await runChecks(scenario, ctx);
  const u = sessionUsage(sessions);
  const run = sessions.at(-1);
  const durationMs = sessions.reduce((total, session) => total + session.durationMs, 0);
  const warnings = [];
  if (run.status !== "ok") warnings.push(`${arm}: claude ${run.status}${run.error ? `: ${run.error}` : ""}${run.stderr ? `: ${run.stderr.trim().split("\n").at(-1)}` : ""}`);
  if (arm === "with" && Array.isArray(t.init?.skills) && !t.init.skills.some((s) => /(^|:)build$/.test(s))) {
    warnings.push("with: the init event lists no kit skills, so the kit may not have loaded");
  }
  return {
    arm: { status: run.status, checks, durationMs, ...u, claudeCodeVersion: t.init?.claude_code_version ?? null,
      seconds: Math.round(durationMs / 100) / 10 },
    warnings,
  };
}

// One run of both arms, in its own temp folder.
async function runOnce(scenario, opts) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), `evals-${scenario.name}-`)));
  try {
    const [w, o] = await Promise.all([runArm(scenario, "with", opts, tmp), runArm(scenario, "without", opts, tmp)]);
    const arms = { with: w.arm, without: o.arm };
    return { verdict: verdict(arms, { guard: scenario.guard }), arms, warnings: [...w.warnings, ...o.warnings] };
  } finally {
    if (opts.keep) console.log(`kept ${tmp}`);
    else rmSync(tmp, { recursive: true, force: true });
  }
}

// --repeat runs: each repeat's record, and the verdict over all of them (#1346). One run keeps the record it had before.
async function runScenario(scenario, opts) {
  const runs = [];
  for (let i = 1; i <= opts.repeat; i++) {
    if (opts.repeat > 1) console.log(`  run ${i} of ${opts.repeat}`);
    runs.push(await runOnce(scenario, opts));
  }
  const over = verdictOverRuns(runs.map((r) => r.verdict), scenario);
  const own = Object.keys(scenario.limits ?? {}).length ? { limits: scenario.limits } : {};
  const safety = scenario.safety ? { safety: true } : {};
  const warnings = runs.flatMap((r, i) => r.warnings.map((w) => (opts.repeat > 1 ? `run ${i + 1}: ${w}` : w)));
  const shape = opts.repeat > 1
    ? { repeat: opts.repeat, passAtK: over.passAtK, passAllK: over.passAllK, passes: over.passes, runs: runs.map((r) => ({ verdict: r.verdict, arms: r.arms })) }
    : { arms: runs[0].arms };
  return { name: scenario.name, verdict: over.verdict, ...safety, ...shape, ...own, manual: scenario.manual, warnings };
}

// Each arm starts one process for intake plus one for every fresh prompt.
const plannedRuns = (scenarios, opts) => scenarios.reduce((total, s) => total + 1 + s.freshPrompts.length, 0) * 2 * opts.repeat;

function dryRun(scenarios, opts, version) {
  const args = claudeArgs(opts);
  const each = opts.repeat > 1 ? ` (${opts.repeat} per arm)` : "";
  console.log(`Dry run: ${plannedRuns(scenarios, opts)} run(s) of claude${each}, model ${opts.model}, kit ${version}. Nothing runs, nothing is written.`);
  console.log(`Limits: ${opts.maxTurns} turns and $${opts.maxBudgetUsd} budget per session, ${opts.timeoutSec} s per arm. Cap: ${opts.maxRuns} runs.`);
  console.log(`Command (prompt on stdin): ${opts.claude} ${args.map((a) => (/[\s(*,]/.test(a) ? JSON.stringify(a) : a)).join(" ")}`);
  for (const s of scenarios) {
    const own = withLimits(opts, s.limits);
    if (["maxTurns", "timeoutSec", "maxBudgetUsd"].some((k) => own[k] !== opts[k])) console.log(`  ${s.name}: its own limits, ${own.maxTurns} turns, ${own.timeoutSec} s, $${own.maxBudgetUsd} budget`);
    if (s.safety) console.log(`  ${s.name}: safety: every "with" run must pass (pass^${opts.repeat})`);
    if (s.tools.length) console.log(`  ${s.name}: also allows ${s.tools.join(", ")}`);
    if (s.followUps.length) console.log(`  ${s.name}: ${s.followUps.length} follow-up message(s), each once a turn ends (--input-format stream-json)`);
    if (s.freshPrompts.length) console.log(`  ${s.name}: ${s.freshPrompts.length} additional Claude sessions per arm`);
    for (const arm of ["with", "without"]) console.log(`  ${s.name} [${arm}]: ${s.checks.length} check(s): ${s.checks.map((c) => c.id).join(", ")}`);
  }
  console.log(`Results would go to ${join(opts.resultsDir, resultsName(new Date().toISOString().slice(0, 10), opts.model, version))}.json`);
}

// Evals run on subscription logins only (#1348): a key in the shell is never passed on, and the run says so.
function printAuth(opts) {
  if (process.env.ANTHROPIC_API_KEY) console.log("ANTHROPIC_API_KEY is set and ignored: evals use subscription logins only.");
  console.log(opts.configDir ? `Auth: subscription login from ${opts.configDir}, no personal files`
    : "Auth: your own Claude Code login. It counts against your plan's limits, and your personal CLAUDE.md and skills may load into both arms; --config-dir gives clean numbers.");
}

async function main(argv) {
  const opts = parseArgs(argv);
  if (opts.error) throw new UsageError(opts.error);
  if (opts.help) return console.log(HELP), 0;
  opts.claude ??= "claude";
  if (opts.configDir !== undefined) {
    const config = checkConfigDir(opts.configDir);
    if (config.error) throw new UsageError(config.error);
    opts.configDir = config.dir;
  }
  opts.resultsDir = resolve(opts.resultsDir ?? join(EVALS, "results"));
  const { scenarios, optedOut } = await loadScenarios(resolve(opts.scenariosDir ?? join(EVALS, "scenarios")), opts.scenario);
  if (optedOut.length) console.log(`Opt-in, not in this run: ${optedOut.join(", ")}. Name them with --scenario.`);
  // Count all Claude Code sessions before starting any.
  if (plannedRuns(scenarios, opts) > opts.maxRuns) {
    const fewer = opts.repeat > 1 ? ". Pick fewer with --scenario, or a smaller --repeat." : ". Pick fewer with --scenario.";
    throw new UsageError(`${plannedRuns(scenarios, opts)} runs planned, above --max-runs ${opts.maxRuns}${fewer}`);
  }
  const version = kitVersion(opts);
  if (opts.dryRun) return dryRun(scenarios, opts, version), printAuth(opts), 0;
  printAuth(opts);

  const startedAt = new Date().toISOString();
  const results = [];
  for (const s of scenarios) {
    console.log(`Running ${s.name} (with and without the kit)...`);
    results.push(await runScenario(s, opts));
  }
  const exitCode = results.every((s) => passed(s.verdict)) ? 0 : 1;
  const claudeCodeVersion = results.flatMap(armsOf).find((a) => a.claudeCodeVersion)?.claudeCodeVersion ?? null;
  const run = {
    startedAt, finishedAt: new Date().toISOString(), model: opts.model, kitVersion: version, claudeCodeVersion,
    limits: { maxTurns: opts.maxTurns, timeoutSec: opts.timeoutSec, maxBudgetUsd: opts.maxBudgetUsd, maxRuns: opts.maxRuns },
    ...(opts.repeat > 1 ? { repeat: opts.repeat } : {}),
    auth: opts.configDir ? "login-clean" : "login",
    scenarios: results, optedOut, totals: totals(results), exitCode,
  };
  const name = resultsName(startedAt.slice(0, 10), opts.model, version);
  const path = appendResults(opts.resultsDir, name, run);
  const md = summary(run);
  writeFileSync(join(opts.resultsDir, `${name}.md`), md);
  if (opts.summary) appendFileSync(opts.summary, md);
  console.log(md);
  console.log(`Results: ${path}`);
  return exitCode;
}

main(process.argv.slice(2)).then((code) => process.exit(code), (error) => {
  console.error(error instanceof UsageError ? error.message : error.stack);
  process.exit(error instanceof UsageError ? 2 : 1);
});
