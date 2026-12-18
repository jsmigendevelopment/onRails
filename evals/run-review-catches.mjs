#!/usr/bin/env node
// Runs the reviewer on each held-out case in an isolated checkout (#2085).
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkConfigDir } from "./lib/args.mjs";
import { claudeArgs, runClaude } from "./lib/claude.mjs";
import { CASES_DIR, loadCases, parseRoute, renderReport, scoreControl, scoreDefect } from "./lib/review-catches.mjs";
import { reviewerExecutable, sandboxReviewer } from "./lib/review-sandbox.mjs";

const PROMPT = "Use the pr-review skill on the uncommitted change in this folder (git diff HEAD). Do not run gh. End with one line per finding as `path:line`. If there are no findings, say No findings.";
const USAGE = "usage: node evals/run-review-catches.mjs --route <model>:<effort> [--cases <dir>] [--claude <bin>] [--config-dir <dir>] [--dry-run]";
const git = (cwd, args, input) => execFileSync("git", ["-c", "user.name=eval", "-c", "user.email=eval@example.com", ...args], {
  cwd, input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  env: { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_NO_REPLACE_OBJECTS: "1" },
});

/** Makes a fresh one-commit repo holding only the case's base tree, with the diff applied uncommitted.
 * The diff goes into the index too, so `git diff HEAD` shows the files it adds. */
export function prepare(repo, base, diff) {
  if (!/^[0-9a-f]{40}$/.test(base)) throw new Error("Case base must be a full Git commit SHA.");
  const dir = mkdtempSync(join(tmpdir(), "review-catches-"));
  try {
    const archiveDir = mkdtempSync(join(tmpdir(), "review-catches-tar-"));
    try {
      const tar = join(archiveDir, "base.tar");
      git(repo, ["archive", "--format=tar", "-o", tar, base, "--", ".", ":(exclude)evals/review-catches"]);
      execFileSync("tar", ["-xf", tar, "-C", dir], { env: {} });
    } finally {
      rmSync(archiveDir, { recursive: true, force: true });
    }
    git(dir, ["init", "-q", "--template="]);
    git(dir, ["add", "-f", "-A"]);
    git(dir, ["commit", "-q", "--allow-empty", "-m", "base"]);
    git(dir, ["apply", "--index", "-"], diff);
    if (existsSync(join(dir, "evals/review-catches"))) throw new Error("Case diff introduces the held-out corpus path.");
    return dir;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

function finalText(stdout) {
  const results = stdout.split("\n").flatMap((line) => {
    try {
      const event = JSON.parse(line);
      return event?.type === "result" ? [event] : [];
    } catch {
      return []; // Non-JSON diagnostic lines are not result events.
    }
  });
  const result = results.at(-1);
  if (result?.subtype !== "success" || result.is_error === true || typeof result.result !== "string" || !result.result.trim()) {
    throw new Error("Reviewer did not return a successful final result.");
  }
  return result.result;
}

async function review(options, { base, diff }) {
  const checkout = prepare(options.repo, base, diff);
  try {
    const sandbox = sandboxReviewer({ ...options, checkout });
    const { model, effort } = options.route;
    const args = [...sandbox.args, ...claudeArgs({ model, maxTurns: 30, maxBudgetUsd: 2 }), "--effort", effort];
    const run = await runClaude({ ...sandbox, args, prompt: PROMPT, timeoutSec: 600 });
    if (run.status !== "ok") throw new Error(`Isolated reviewer ${run.status} (exit ${run.exitCode ?? "unavailable"}).`);
    return finalText(run.stdout);
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
}

async function scoreArm(options, c, arm, score) {
  try {
    return score(await review(options, { base: c.base, diff: c[arm] }));
  } catch (error) {
    process.stderr.write(`${c.id} (${arm}): ${error.message}\n`);
    return "error";
  }
}

async function main(argv) {
  const flag = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const route = parseRoute(flag("--route"));
  if (!route || ["--cases", "--claude", "--config-dir"].some((name) => argv.includes(name) && !flag(name))) {
    process.stderr.write(USAGE + "\n");
    return 2;
  }
  const casesDir = flag("--cases") ?? CASES_DIR;
  const cases = loadCases(casesDir);
  if (cases.length === 0) throw new Error(`No accepted cases in ${casesDir}.`);
  if (!flag("--cases") && cases.length < 10) throw new Error("The default benchmark requires at least ten accepted cases.");
  if (argv.includes("--dry-run")) {
    process.stdout.write(`would run ${cases.length} case(s) at ${route.model}:${route.effort}, two reviews each (defect and control)\n`);
    return 0;
  }
  const config = flag("--config-dir") ? checkConfigDir(flag("--config-dir")) : {};
  if (config.error) throw new Error(config.error);
  const reviewer = reviewerExecutable(flag("--claude") ?? "claude");
  const options = { repo: process.cwd(), cases: casesDir, route, reviewer, configDir: config.dir };
  const results = [];
  for (const c of cases) {
    const defect = await scoreArm(options, c, "defect", (output) => scoreDefect(output, c));
    const control = await scoreArm(options, c, "control", scoreControl);
    results.push({ id: c.id, defect, control });
  }
  process.stdout.write(renderReport({ route, results }));
  return results.some(({ defect, control }) => defect === "error" || control === "error") ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
