#!/usr/bin/env node
// Runs the reviewer on each held-out case in a throwaway clone and scores it (#2085).
// Usage: node evals/run-review-catches.mjs --route <model>:<effort> [--cases <dir>] [--claude <bin>] [--dry-run]
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeArgs, claudeEnv, runClaude } from "./lib/claude.mjs";
import { CASES_DIR, loadCases, parseRoute, renderReport, scoreControl, scoreDefect } from "./lib/review-catches.mjs";

const PROMPT = "Use the pr-review skill on the uncommitted change in this folder (git diff HEAD). Do not run gh. End with one line per finding as `path:line`.";

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=eval", "-c", "user.email=eval@example.com", ...args], { cwd, stdio: ["ignore", "pipe", "pipe"] });

/** Makes a fresh one-commit repo holding only the case's base tree, with the diff applied uncommitted. No other ref or
 * object comes along, so the reviewer under test can't read the held-out cases or a later fix through git. */
export function prepare(repo, base, diff) {
  const dir = mkdtempSync(join(tmpdir(), "review-catches-"));
  const tar = join(mkdtempSync(join(tmpdir(), "review-catches-tar-")), "base.tar");
  git(repo, "archive", "--format=tar", "-o", tar, base, "--", ".", ":(exclude)evals/review-catches");
  execFileSync("tar", ["-xf", tar, "-C", dir]);
  rmSync(dirname(tar), { recursive: true, force: true });
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  const patch = join(dirname(dir), `${basename(dir)}.diff`);
  writeFileSync(patch, diff);
  git(dir, "apply", patch);
  rmSync(patch);
  return dir;
}

/** The reviewer's final text, from the stream-json events. */
function finalText(stdout) {
  const results = stdout.split("\n").flatMap((line) => {
    try {
      const event = JSON.parse(line);
      return event.type === "result" ? [String(event.result ?? "")] : [];
    } catch {
      return [];
    }
  });
  return results.at(-1) ?? "";
}

async function review({ repo, base, diff, route, claude }) {
  const dir = prepare(repo, base, diff);
  try {
    const args = [...claudeArgs({ model: route.model, maxTurns: 30, maxBudgetUsd: 2 }), "--effort", route.effort];
    const run = await runClaude({ bin: claude, args, cwd: dir, env: claudeEnv(process.env), prompt: PROMPT, timeoutSec: 600 });
    return finalText(run.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main(argv) {
  const flag = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const route = parseRoute(flag("--route"));
  if (!route) {
    console.error("usage: node evals/run-review-catches.mjs --route <model>:<effort> [--cases <dir>] [--claude <bin>] [--dry-run]");
    return 2;
  }
  const cases = loadCases(flag("--cases") ?? CASES_DIR);
  if (argv.includes("--dry-run")) {
    console.log(`would run ${cases.length} case(s) at ${route.model}:${route.effort}, two reviews each (defect and control)`);
    return 0;
  }
  const repo = process.cwd();
  const claude = flag("--claude") ?? "claude";
  const results = [];
  for (const c of cases) {
    const defect = scoreDefect(await review({ repo, base: c.base, diff: c.defect, route, claude }), c);
    const control = scoreControl(await review({ repo, base: c.base, diff: c.control, route, claude }));
    results.push({ id: c.id, defect, control });
  }
  process.stdout.write(renderReport({ route, results }));
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
