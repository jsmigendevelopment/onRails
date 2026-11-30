// Shared by the ci local tests that use a real git repo with a bare origin in the temp folder (#200, #982). Only gh is
// faked, and the remote's name: git answers `remote get-url origin` with a github.com URL while fetch and push go to
// the bare origin, so nothing reaches GitHub. Every child gets an env from safeEnv() (#191).
import { execFileSync } from "./child.mjs";
import { mkdirSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { realRun } from "../src/ci-local.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

export const FULL = "# Stack\n\n## Automation level\n\n- **Level:** full\n";
const ENV = safeEnv();
export const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 });

/**
 * A repo whose main holds `files` ({ path: text }) and `links` ({ path: target }), pushed to a bare origin.
 * prepare(dir) adds more to the work tree first, such as a file whose name is not UTF-8.
 */
export function realRepo({ files = {}, links = {}, prepare } = {}) {
  const base = tmp("onrails-ci-real-");
  const dir = join(base, "app");
  const origin = join(base, "origin.git");
  git(base, "init", "-q", "--bare", "-b", "main", origin);
  git(base, "init", "-q", "-b", "main", dir);
  for (const [path, text] of Object.entries(files)) put(dir, path, text);
  for (const [path, target] of Object.entries(links)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    symlinkSync(target, join(dir, path));
  }
  prepare?.(dir);
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "root");
  git(dir, "remote", "add", "origin", origin);
  git(dir, "push", "-q", "-u", "origin", "main");
  git(dir, "remote", "set-head", "origin", "main");
  return { base, dir, origin };
}

export const worktrees = (dir) => git(dir, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree "));

/** realRun for git, except the remote's name; gh answered from a table. Every call is in `calls`, its options in `opts`. */
export function realGit() {
  const calls = [];
  const opts = [];
  const gh = {
    "api --method PUT repos/acme/app/actions/permissions -F enabled=false": { ok: true, out: "" },
    "api repos/acme/app": { ok: true, out: JSON.stringify({ default_branch: "main" }) },
  };
  const run = (cmd, args, options) => {
    const line = args.join(" ");
    calls.push(`${cmd} ${line}`);
    opts.push({ cmd, args, options });
    if (cmd === "git" && line === "remote get-url origin") return { ok: true, out: "https://github.com/acme/app.git", err: "" };
    if (cmd === "gh") return gh[line] ?? { ok: true, out: JSON.stringify({ number: 7, html_url: "https://github.com/acme/app/pull/8" }), err: "" };
    return realRun(cmd, args, options);
  };
  return { run, calls, opts };
}
