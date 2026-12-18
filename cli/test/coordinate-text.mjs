// The coordinate skill as the loop loads it across a sweep: SKILL.md is the short form, and each loop step's full
// text, the API budget and the full rules live in references the skill loads when it gets there (#2380). The
// references come first, in skill order, so a test that finds a step by its number or heading reads the full text,
// not the short form in SKILL.md.
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));

/** The step references, in loop order. */
export const COORDINATE_STEPS = ["live-thread", "timers", "sweep-start", "dispatch", "checks", "merge", "sweep-end", "github-budget", "rules"]
  .map((name) => `references/${name}.md`);

/**
 * The step references and SKILL.md of one copy of the coordinate skill, joined.
 * `where` is the skill folder or its SKILL.md, absolute or relative to the repo (default: the master copy).
 */
export function coordinateText(where = ".agents/skills/coordinate") {
  const full = where.startsWith("/") || /^[A-Za-z]:[\\/]/.test(where) ? where : join(REPO, where);
  const dir = basename(full) === "SKILL.md" ? dirname(full) : full;
  return [...COORDINATE_STEPS, "SKILL.md"].map((file) => readFileSync(join(dir, file), "utf8")).join("\n");
}
