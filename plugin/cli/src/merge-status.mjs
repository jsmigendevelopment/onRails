// doctor's merge line (#2348): approved-but-unmerged pull requests and the hours since the last merge, from the
// summary the coordinate skill's merge-ready.mjs saves after each sweep (merge-ready-state.mjs has the format).
// doctor makes no GitHub call for it: it shows the last sweep, with its time.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MARKS } from "./marks.mjs";
import { githubRepo } from "./preflight-ci.mjs";

const RUN = "node .agents/skills/coordinate/scripts/merge-ready.mjs --repo";

export const mergeStatusFile = (home, repo) => join(home, ".onrails", "merge-ready", `${repo.replace("/", "__")}.json`);

export function mergeChecks(projectDir, sys) {
  const remote = sys.probe("git", ["remote", "get-url", "origin"], { cwd: projectDir });
  const repo = remote?.ok ? githubRepo(remote.out) : null;
  if (!repo) return [];
  let s;
  try {
    s = JSON.parse(readFileSync(mergeStatusFile(sys.home, repo), "utf8"));
  } catch {
    return [{ status: MARKS.INFO, label: `Merges for ${repo} not checked: no merge sweep has run on this machine (${RUN} ${repo})` }];
  }
  const when = `sweep at ${String(s.at).slice(0, 16).replace("T", " ")} UTC`;
  const knownHours = Number.isFinite(s.hours);
  const since = knownHours ? `last merge ${s.hours.toFixed(1)} h ago` : "no merge listed";
  if (s.error && !s.alarm) return [{
    status: MARKS.INFO,
    label: `Merges for ${repo}: the ${when} couldn't read GitHub (${s.error})${knownHours ? ` · ${since}` : ""}`,
  }];
  const waiting = Array.isArray(s.approved) ? s.approved : [];
  const evidence = s.error ? `${when}, incomplete GitHub evidence (${s.error})` : when;
  const label = `${waiting.length} approved but unmerged${waiting.length ? ` (${waiting.join(", ")})` : ""}, ${since} (${evidence})`;
  if (!s.alarm) return [{ status: MARKS.OK, label: `Merges for ${repo}: ${label}` }];
  return [{
    status: MARKS.FAIL, required: false, label: `🔴 Merges for ${repo} are overdue: ${label}`,
    fix: `Run the merge sweep and act on its hold lines: ${RUN} ${repo}`,
  }];
}
