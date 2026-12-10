#!/usr/bin/env node
// Caps each skill's `description:` (#1790). Every session loads every description, so each byte costs every session.
// The description keeps the trigger phrases; the summary of steps goes in the body. sync-skills.mjs --check runs this.
// Usage:  node scripts/skill-descriptions.mjs [skills dir]   list each description's bytes and the total; exit 1 over the cap
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The most bytes a skill's description may have. */
export const MAX_DESCRIPTION_BYTES = 250;

/** The description's value from a SKILL.md's frontmatter, or null when it has none on one line. */
export function description(text) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  const lines = front ? front[1].split(/\r?\n/) : [];
  const at = lines.flatMap((line, i) => (/^description:/.test(line) ? [i] : []));
  // YAML keeps the last of two keys, so a second one would go unmeasured.
  if (at.length !== 1) return null;
  const value = /^description:[ \t]*(.*?)[ \t]*$/.exec(lines[at[0]])[1];
  // A block scalar (`>` or `|`), a quote left open, or an indented next line carries the value past this line.
  if (!value || /^[>|]/.test(value)) return null;
  if (/^"/.test(value) && !/^"(?:[^"\\]|\\.)*"$/.test(value)) return null;
  if (/^'/.test(value) && !/^'(?:[^']|'')*'$/.test(value)) return null;
  const next = lines.slice(at[0] + 1).find((line) => line.trim() !== "");
  return next !== undefined && /^\s/.test(next) ? null : value;
}

/** Each skill under `dir` as { file, bytes }, bytes null when its description is missing or not on one line. */
export function measure(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, "SKILL.md")))
    .map((entry) => join(dir, entry.name, "SKILL.md"))
    .sort()
    .map((file) => {
      const value = description(readFileSync(file, "utf8"));
      return { file, bytes: value === null ? null : Buffer.byteLength(value, "utf8") };
    });
}

/** One line per skill under `dir` whose description is missing, not on one line, or over the cap. */
export function descriptionProblems(dir, max = MAX_DESCRIPTION_BYTES) {
  return measure(dir).flatMap(({ file, bytes }) => {
    if (bytes === null) return [`no one-line description: ${file}`];
    if (bytes > max) return [`description is ${bytes} bytes, over ${max}: ${file}. Keep the trigger phrases; move the steps to the body.`];
    return [];
  });
}

function main(dir) {
  const skills = measure(dir);
  for (const { file, bytes } of skills) console.log(`${String(bytes ?? "-").padStart(5)}  ${file}`);
  console.log(`${String(skills.reduce((sum, { bytes }) => sum + (bytes ?? 0), 0)).padStart(5)}  total, ${skills.length} skills`);
  const problems = descriptionProblems(dir);
  if (problems.length) console.error(problems.join("\n"));
  return problems.length ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv[2] ?? ".agents/skills");
}
