// Shared by the check-outline tests (#1114): an outline's text, a post that opens with its opener, and a runner that
// writes a temp project and starts the script there.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

export const REPO = fileURLToPath(new URL("../..", import.meta.url));
export const SKILL_DIR = ".agents/docs/writing-for-people";
const SCRIPT = join(REPO, ".agents/tools/writing/scripts/check-outline.mjs");
export const read = (path) => readFileSync(join(REPO, path), "utf8").replace(/\r\n/g, "\n");

/** An outline's text: the four fields, each overridable; null leaves a field out. */
export function outline(fields = {}) {
  const f = { research: "docs/research/topic.md", opener: "Plain words, first line.\nThe second line says what you get.", approved_by: "person", approved_revision: "r3", ...fields };
  const lines = ["---", "title: A post"];
  for (const [key, value] of Object.entries(f)) {
    if (value === null) continue;
    if (key === "opener") lines.push(`opener: |\n${value.split("\n").map((l) => (l ? `  ${l}` : "")).join("\n")}`);
    else lines.push(`${key}: ${value}`);
  }
  return [...lines, "---", "", "# Outline", ""].join("\n");
}
export const POST = "# A post\n\nPlain words, first line.\nThe second line says what you get.\n\nThe body goes on.\n";

/** A project's files: a research file and a docs/stack.md below Full, with `more` on top; undefined leaves one out. */
export const project = (more = {}) => ({ "docs/research/topic.md": "# Research\n\nThe leads weighed.\n", "docs/stack.md": "- **Level:** recommended\n", ...more });

/** Writes files ({ path: text }) into a fresh project folder and runs the script there with `args`. */
export function run(files, args) {
  const dir = tmp("onrails-outline-");
  for (const [name, text] of Object.entries(files)) if (text !== undefined) put(dir, name, text);
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: "utf8", env: safeEnv() });
  return { dir, code: r.status, out: r.stdout, err: r.stderr, lines: r.stdout.split(/\r?\n/).filter(Boolean) };
}
