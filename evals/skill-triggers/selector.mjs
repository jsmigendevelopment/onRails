#!/usr/bin/env node
// Skill trigger check for #2379: do the shortened skill descriptions still pick the same skill as the longer ones?
// A selector (a fresh model with no other context) sees only the skill names and descriptions and the prompts, and
// picks one skill per prompt, or "none". It runs once on descriptions-before.json and once on the current SKILL.md
// files. The check passes when every prompt gets the same pick from both, and each pick is one the prompt expects.
// Usage:
//   node evals/skill-triggers/selector.mjs prompt before|now   print the selector's brief (no expected picks in it)
//   node evals/skill-triggers/selector.mjs score <before.json> <now.json>   compare two {"t01": "skill", ...} files
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { description, measure } from "../../scripts/skill-descriptions.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const SKILLS = join(HERE, "..", "..", ".agents", "skills");

export const prompts = () => JSON.parse(readFileSync(join(HERE, "prompts.json"), "utf8"));

/** { name: description } for "before" (the snapshot) or "now" (the SKILL.md files). */
export function descriptions(which) {
  if (which === "before") return JSON.parse(readFileSync(join(HERE, "descriptions-before.json"), "utf8")).skills;
  if (which !== "now") throw new Error(`which is before or now, not ${which}`);
  return Object.fromEntries(
    measure(SKILLS).map(({ file }) => [file.split(/[\\/]/).at(-2), description(readFileSync(file, "utf8"))]),
  );
}

/** The selector's brief: skills sorted by name, prompts in file order, and no expected picks. */
export function brief(which) {
  const skills = Object.entries(descriptions(which)).sort(([a], [b]) => a.localeCompare(b));
  return [
    "You are choosing which skill an agent loads for a user's message. You see only each skill's name and description.",
    "For each message, pick the one skill whose description best fits it, or `none` if no description fits.",
    "Answer with JSON only: an object from message id to skill name, e.g. {\"t01\": \"build\"}.",
    "",
    "Skills:",
    ...skills.map(([name, text]) => `- ${name}: ${text}`),
    "",
    "Messages:",
    ...prompts().map(({ id, prompt }) => `- ${id}: ${prompt}`),
  ].join("\n");
}

/** Each prompt's two picks, whether they agree, and whether each is one the prompt expects. */
export function score(before, now) {
  const rows = prompts().map(({ id, expect }) => {
    const b = before[id] ?? "(missing)";
    const n = now[id] ?? "(missing)";
    return { id, before: b, now: n, same: b === n, expected: expect.includes(n) };
  });
  return { rows, pass: rows.every((r) => r.same && r.expected) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === "prompt") {
    console.log(brief(a));
  } else if (cmd === "score") {
    const read = (f) => JSON.parse(readFileSync(f, "utf8"));
    const { rows, pass } = score(read(a), read(b));
    for (const r of rows) console.log(`${r.id}  ${r.before.padEnd(26)} ${r.now.padEnd(26)} ${r.same ? "same" : "DIFFERENT"}${r.expected ? "" : "  UNEXPECTED"}`);
    console.log(pass ? "pass: every prompt picks the same, expected skill" : "fail");
    process.exitCode = pass ? 0 : 1;
  } else {
    console.error("usage: selector.mjs prompt before|now | score <before.json> <now.json>");
    process.exitCode = 2;
  }
}
