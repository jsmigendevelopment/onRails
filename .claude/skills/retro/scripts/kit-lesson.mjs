#!/usr/bin/env node
// The only way a kit lesson leaves a retro (#2416): `npx onrails lesson check` at the boundary, then a local copy.
// Nothing is sent: no sender bound to the owner's consent exists yet, so an accepted lesson stays in this clone's git
// folder (never tracked, never pushed). It makes no GitHub call, and no line it prints holds the draft's text.
//   node kit-lesson.mjs stage <draft.json> [--dir <repo>] [--now <ISO time>]
// Exit 0 kept locally, 1 refused by lesson check (nothing kept), 2 lesson check or git could not run.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const USAGE = "usage: kit-lesson.mjs stage <draft.json> [--dir <repo>] [--now <ISO time>]";
const FIELD = /^\s+([a-z_]+|\(extra key\)): ([a-z-]+|contains a project term \([a-z -]+\))$/;
const NOT_SENT = "Nothing was sent upstream: no sender bound to the owner's consent exists yet.";
const LOCAL_FIX = "The finding's own fix in this project is still open to you: file it here as a project issue.";

/** The default check: the CLI's `lesson check`, its output captured and never passed on as is. */
export function npxCheck(file, dir) {
  const out = spawnSync("npx", ["--yes", "onrails", "lesson", "check", file, "--project", dir], { encoding: "utf8" });
  return { status: out.status ?? 2, stderr: out.stderr ?? "" };
}

/** Only the `field: rule` lines lesson check prints, matched in full, so no refused text can come through. */
export const fieldLines = (stderr) => String(stderr).split("\n").filter((l) => FIELD.test(l)).map((l) => l.trim());

/** The folder kept lessons go in: inside the clone's git folder, or null when dir is no git repo. */
function lessonFolder(dir) {
  const out = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd: dir, encoding: "utf8" });
  if (out.status !== 0) return null;
  const gitDir = out.stdout.trim();
  return join(isAbsolute(gitDir) ? gitDir : resolve(dir, gitDir), "onrails", "kit-lessons");
}

/** Stages one draft: [lines, exit code]. `check(file, dir)` returns { status, stderr } as lesson check exits. */
export function stage(file, { dir = process.cwd(), now = Date.now(), check = npxCheck } = {}) {
  if (!file || !existsSync(file) || !lstatSync(file).isFile()) return [["kit-lesson: name a draft file (a regular file)", USAGE], 2];
  const folder = lessonFolder(dir);
  if (!folder) return [["kit-lesson: not a git repo, so there is nowhere local to keep the lesson. Nothing was kept or sent."], 2];
  const { status, stderr } = check(file, dir);
  if (status === 1) {
    const fields = fieldLines(stderr);
    return [[`Kit lesson refused by lesson check (${fields.length || "unknown"} problem${fields.length === 1 ? "" : "s"}). Nothing was kept or sent.`,
      ...fields.map((f) => `  ${f}`),
      "Rewrite it in the kit's own words (no names from this project) and stage it again, or drop it.", LOCAL_FIX], 1];
  }
  if (status !== 0) return [["kit-lesson: lesson check could not run. Nothing was kept or sent.", LOCAL_FIX], 2];
  mkdirSync(folder, { recursive: true });
  const day = new Date(now).toISOString().slice(0, 10);
  const taken = readdirSync(folder).filter((n) => n.startsWith(`${day}-`)).length;
  const name = `${day}-${taken + 1}.json`;
  copyFileSync(file, join(folder, name));
  return [[`Kit lesson accepted and kept locally as ${name} in the clone's git folder (onrails/kit-lessons).`, NOT_SENT, LOCAL_FIX], 0];
}

function parse(argv) {
  const [mode, file, ...rest] = argv;
  if (mode !== "stage") return null;
  const opts = { file };
  while (rest.length) {
    const [flag, value] = [rest.shift(), rest.shift()];
    if (value === undefined || !["--dir", "--now"].includes(flag)) return null;
    opts[flag.slice(2)] = flag === "--now" ? Date.parse(value) : value;
  }
  return Number.isNaN(opts.now) ? null : opts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parse(process.argv.slice(2));
  const [lines, code] = opts ? stage(opts.file, opts) : [[USAGE], 2];
  (code === 0 ? console.log : console.error)(lines.join("\n"));
  process.exitCode = code;
}
