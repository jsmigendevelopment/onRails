#!/usr/bin/env node
// Caps each skill's `description:` (#1790). Every session loads every description, so each byte costs every session.
// The description keeps the trigger phrases; the summary of steps goes in the body. sync-skills.mjs --check runs this.
// It reads no YAML. It allows only frontmatter whose description it can measure exactly as YAML reads it, and fails
// closed on everything else, so a value YAML reads as longer, or cannot read at all, never passes.
// Usage:  node scripts/skill-descriptions.mjs [skills dir]   list each description's bytes and the total; exit 1 over the cap
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The most bytes a skill's description may have. */
export const MAX_DESCRIPTION_BYTES = 250;

// YAML 1.1 also breaks lines at CR, U+0085, U+2028 and U+2029, and refuses other control characters.
const UNSAFE_CHAR = /[^\t\n\x20-\x7E\xA0-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]|[\u2028\u2029]/u;
// A top-level line this check can read: a plain key, then a colon. Quoted, explicit (`?`), aliased or tagged keys fail.
const PLAIN_KEY = /^[A-Za-z0-9_][\w.-]*[ \t]*:(?:[ \t]|$)/;
const SKIPPED = /^(?:[ \t]*$|#)/;

/** A line's key as YAML might read it: lower-cased, without a leading `?`, quotes or spaces before the colon. */
const keyOf = (line) => /^\s*(?:\?\s*)?([^:]*)/.exec(line)[1].trim().replace(/^["']|["']$/g, "").trim().toLowerCase();
const isDescription = (line) => keyOf(line) === "description";

/** The text YAML reads from a one-line value, or null unless it is a plain scalar or a quoted string closed on the line. */
function scalar(value) {
  if (value === "" || /^\s|\s$/.test(value)) return null;
  const single = /^'((?:[^']|'')*)'$/.exec(value);
  if (single) return single[1].replace(/''/g, "'");
  // Double quotes allow escapes (`\L` is three bytes, `\x41` one), so a backslash fails rather than being decoded.
  const double = /^"([^"\\]*)"$/.exec(value);
  if (double) return double[1];
  // A plain scalar may not start with an indicator (alias, anchor, tag, block, flow, quote) or hold a key or a comment.
  if (/^(?:[,[\]{}#&*!|>'"%@`]|[-?:](?:\s|$))/.test(value) || /:(?:\s|$)|\s#/.test(value)) return null;
  return value;
}

/** True when a `---` block after the frontmatter holds a description key: YAML would read it as a second document. */
function secondDescription(rest) {
  return rest.split(/^---[ \t]*$/m).slice(0, -1).some((block) => block.split("\n").some(isDescription));
}

/** The description YAML reads from a SKILL.md's frontmatter, or null when this check can't be sure of it. */
export function description(text) {
  const normal = text.replace(/\r\n/g, "\n");
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(normal);
  if (!front || UNSAFE_CHAR.test(front[1]) || secondDescription(normal.slice(front[0].length))) return null;
  const lines = front[1].split("\n");
  if (lines.some((line) => !SKIPPED.test(line) && !/^[ \t]/.test(line) && !PLAIN_KEY.test(line))) return null;
  const at = lines.flatMap((line, i) => (isDescription(line) ? [i] : []));
  if (at.length !== 1 || !lines[at[0]].startsWith("description: ")) return null;
  // An indented next line carries the value on, even past blank lines and comments.
  const next = lines.slice(at[0] + 1).find((line) => !SKIPPED.test(line));
  if (next !== undefined && /^[ \t]/.test(next)) return null;
  return scalar(lines[at[0]].slice("description: ".length));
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
