// Shared fixtures for the retro window tests (#3632 slice 1): temp repos whose origin/main is set by hand, the sweep's
// saved lists, and runners for retro-due.mjs and retro-window.mjs. No network and no model.
import { execFileSync, spawnSync } from "./child.mjs";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPTS = join(REPO, ".agents/skills/retro/scripts");
export const NOW = "2026-12-10T12:00:00Z";
const GIT_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

export const git = (dir, args, at) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
  cwd: dir, encoding: "utf8", env: safeEnv({ ...GIT_ENV, ...(at ? { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } : {}) }),
});

/** Commits `files` at `at` with `subject` on the current branch. */
export function commit(dir, subject, at, files = { [`f-${at}.txt`]: at }) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", subject], at);
}

export const publish = (dir) => git(dir, ["update-ref", "refs/remotes/origin/main", "main"]);

/** A repo on main with origin owner/app after `steps`, each [subject, time, files?]; origin/main is main. */
export function repo(steps) {
  const dir = tmp("onrails-retro-window-");
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["remote", "add", "origin", "https://github.com/owner/app.git"]);
  for (const [subject, at, files] of steps) commit(dir, subject, at, files);
  publish(dir);
  return dir;
}

export const merges = (n, from) => Array.from({ length: n }, (_, i) => [`change ${i} (#${100 + i})`, new Date(Date.parse(from) + (i + 1) * 60e3).toISOString()]);
export const start = ["start", "2026-12-01T09:00:00Z"];
export const retro = (name, at) => ["retro (#90)", at, { [`docs/retros/${name}`]: "# Retro\n" }];

function node(script, args, dir, now = NOW) {
  const env = safeEnv({ ...GIT_ENV, HOME: tmp("onrails-retro-home-"), ONRAILS_TRUSTED_ACCOUNTS: "" });
  return spawnSync(process.execPath, [join(SCRIPTS, script), ...args, "--now", now], { cwd: dir, encoding: "utf8", env });
}

/** One sweep with the given open pull requests and ledger rows. */
export function sweep(dir, { prs = [], ledger = [], now } = {}) {
  const base = join(dir, "..", dir.split("/").pop());
  writeFileSync(`${base}-prs.json`, JSON.stringify(prs));
  writeFileSync(`${base}-ledger.json`, JSON.stringify(ledger));
  return node("retro-due.mjs", ["sweep", "--prs", `${base}-prs.json`, "--ledger", `${base}-ledger.json`], dir, now);
}

export const windowCli = (dir, args, now) => node("retro-window.mjs", args, dir, now);
export const due = (dir, args = [], now) => node("retro-due.mjs", args, dir, now);
export const gather = (dir, args, now) => node("retro-gather.mjs", args, dir, now);

/** The private record's events, as written (every line, so a duplicate would show). */
export function events(dir) {
  const file = join(dir, ".git", "onrails", "retro-windows.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
}

export const phases = (dir, window) => events(dir).filter((e) => !window || e.window === window).map((e) => e.phase + (e.reason ? `:${e.reason}` : ""));
export const pr = (number, title, headRefName, login = "owner") => ({ number, title, headRefName, author: { login, is_bot: false }, isCrossRepository: false });
