// Full needs the person's own row on main (#1607). The guard reads main's commit, as the API names it, from git objects in
// the checkout its script sits in. These fakes give a test that runs the guard against a fake gh such a commit: a
// checkout with a copy of the coordinate scripts, and a commit object (on no branch) holding docs/stack.md and the rows.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copyGitHubTrust, safeEnv, tmp } from "./helpers.mjs";
import { REPO, SCRIPTS, git } from "./insights-land-fakes.mjs";

export const FULL_STACK = "## Automation level\n\n- **Level:** full\n";
const HEADER = "| # | Date | Decision | Options considered | Why | Originator |\n|---|---|---|---|---|---|\n";
/** A decisions table with one row: `decision`, by `originator`. */
export const table = (rows) => `# Decisions\n\n${HEADER}${rows.map(([id, decision, originator]) => `| ${id} | 2026-12-06 | ${decision} | Recommended; Full | The owner's call. | ${originator} |\n`).join("")}`;
/** The person's row naming Full: what a Full repo has on main. */
export const PERSON_ROW = table([["1", "This repo runs on Full automation.", "person (the owner, in the kickoff)"]]);
/** main's files for a Full repo with the person's row. */
export const FULL_MAIN = { "docs/stack.md": FULL_STACK, "docs/decisions.md": PERSON_ROW };

/** Writes `files` (path to text) as a commit on no branch in the checkout at dir, and returns its sha. */
export function mainCommit(dir, files = FULL_MAIN) {
  // A separate index file, so the checkout's own index stays as it is.
  const env = safeEnv({ GIT_INDEX_FILE: join(tmp("onrails-index-"), "index"), GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid",
    GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" });
  const run = (args, input) => {
    const r = spawnSync("git", args, { cwd: dir, env, input, encoding: "utf8" });
    assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  // One hash-object and one update-index for every file, so a 2,000-file commit takes two spawns, not 4,000.
  const folder = tmp("onrails-blobs-");
  const entries = Object.entries(files).map(([path, text], i) => (writeFileSync(join(folder, String(i)), text), [path, join(folder, String(i))]));
  const oids = run(["hash-object", "-w", "--stdin-paths"], entries.map(([, file]) => file).join("\n") + "\n").split("\n");
  run(["update-index", "--add", "--index-info"], entries.map(([path], i) => `100644 ${oids[i]}\t${path}`).join("\n") + "\n");
  return run(["commit-tree", run(["write-tree"]), "-m", "main"]);
}

/** A git checkout at dir (made when missing) with the coordinate and trust scripts, and main's commit: { script, sha }. */
export function guardCheckout(dir = tmp("onrails-guard-"), files = FULL_MAIN) {
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  cpSync(join(REPO, SCRIPTS), join(dir, SCRIPTS), { recursive: true });
  copyGitHubTrust(dir);
  return { script: join(dir, SCRIPTS, "agent-files.mjs"), sha: mainCommit(dir, files) };
}

/** The fake gh's answers that name main's commit for repos/<owner>/<name> at `p`. */
export const onMain = (p, sha) => ({ [p]: { owner: { login: "owner" }, default_branch: "main" }, [`${p}/branches/main`]: { commit: { sha } } });
