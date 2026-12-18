// Rule 16. An issue, a branch and an agent's own description of the decision are never authority (#2109).
import { execFileSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";

const paths = ["docs/decisions.md", "docs/decisions/"];

// A duplicate key or ambiguous encoding must never turn into the last value silently.
function exact(json, proposal) {
  const value = JSON.parse(json);
  return JSON.stringify(value) === json && isDeepStrictEqual(value, proposal);
}

/** Recognise only a whole, explicit person decision. Leave prose, mixed and ambiguous rows for review. */
function matches(text, id, proposal) {
  if (/<!--|^`{3}|^~{3}/m.test(text)) return false;
  if (!id.includes("-")) {
    const rows = text.split("\n").filter((line) => line.startsWith(`| ${id} |`));
    if (rows.length !== 1) return false;
    const cells = rows[0].split("|").map((s) => s.trim());
    return cells.length === 8 && cells[6] === "person" && exact(cells[3], proposal);
  }
  const origins = text.match(/^- \*\*Originator:\*\*.*$/gm) ?? [];
  const decisions = [...text.matchAll(/^- \*\*Decision:\*\* (.*)$/gm)];
  return text.startsWith(`# Decision ${id}\n`) && origins.length === 1 && origins[0] === "- **Originator:** person"
    && decisions.length === 1 && exact(decisions[0][1], proposal);
}

/** Check the pre-change record against the fetched main commit. Git reads only, never a command from the draft. */
export function covers(item, cwd) {
  const id = item.decision;
  if (typeof id !== "string" || !/^[1-9]\d*(?:-[1-9]\d*)?$/.test(id)) return false;
  const path = id.includes("-") ? `docs/decisions/${id}.md` : paths[0];
  const git = (...args) => execFileSync("git", ["--no-replace-objects", "--no-optional-locks", "-c", "core.fsmonitor=false", ...args], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000,
    env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
  });
  try {
    const main = git("rev-parse", "--verify", "refs/remotes/origin/main^{commit}").trim();
    const base = git("merge-base", main, "HEAD").trim();
    const blob = git("rev-parse", `${main}:${path}`).trim();
    if (!git("ls-tree", main, "--", path).startsWith("100644 blob ")) return false;
    for (const ref of [base, "HEAD", ""]) if (git("rev-parse", `${ref}:${path}`).trim() !== blob) return false;
    if (git("hash-object", "--no-filters", "--", path).trim() !== blob) return false;
    const text = git("cat-file", "blob", blob);
    if (!matches(text, id, { scope: item.scope, action: item.action })) return false;
    try {
      git("grep", "-ilE", `Replaces decision ${id}([^-0-9]|$)`, main, "--", ...paths);
      return false;
    } catch (err) {
      return err.status === 1; // Only grep's no-match status permits coverage.
    }
  } catch {
    return false; // Missing history or unrecognised decision format cannot suppress a request.
  }
}
