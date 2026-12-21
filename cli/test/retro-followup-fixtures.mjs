// Shared fixtures for the #3632 slice 2 tests: a temp git repo with a made-up origin and dated retros. Offline only.
import { execFileSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

export const SELF = "cedar-lane/fix-followup-app";
export const OTHER = "acme-upstream/widgets";
export const NOW = Date.parse("2026-12-20T12:00:00Z");

/** A git repo whose origin is github.com/SELF, holding `files`. */
export function repo(files = {}) {
  const dir = tmp("onrails-3632-");
  put(dir, "README.md", "app\n");
  for (const [path, text] of Object.entries(files)) put(dir, path, text);
  const env = safeEnv({ GIT_AUTHOR_NAME: "Ada Quill", GIT_AUTHOR_EMAIL: "ada@quill.test", GIT_COMMITTER_NAME: "Ada Quill",
    GIT_COMMITTER_EMAIL: "ada@quill.test", GIT_CONFIG_NOSYSTEM: "1" });
  for (const args of [["init", "-q"], ["remote", "add", "origin", `https://github.com/${SELF}.git`], ["add", "."], ["commit", "-q", "--no-verify", "-m", "start"]]) {
    execFileSync("git", args, { cwd: dir, env });
  }
  return dir;
}

/** A retro whose Actions table holds `rows` (each the nine cells of the current table). */
export const retro = (rows) => `# Retro\n\n## Actions\n\n| ID | Finding | Action | Owner | Due | Disposition | Check on a future run | Link | Verified |\n|---|---|---|---|---|---|---|---|---|\n${rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}\n`;

/** One follow-up fact; `over` replaces any field. */
export const fact = (over = {}) => ({ repo: SELF, issue: 42, commit: "a1b2c3d4e5f6", checked: "2026-12-15", result: "pass", evidence: "docs/insights/2026-12-15/run.json", ...over });
