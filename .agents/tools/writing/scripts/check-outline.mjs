// The outline gate for a long post (#1114, from #1107): no section is assigned before the outline names its research
// and holds an approved opener, and the assembled post opens with exactly the approved words.
//   node .agents/skills/writing-for-people/scripts/check-outline.mjs ready <outline.md> [--library-checkout <dir>]
//   node .agents/skills/writing-for-people/scripts/check-outline.mjs opener <outline.md> <post.md>
// Run from the project root: the research path is read from there, and so is the automation level in docs/stack.md.
// ready prints each problem on its own line; opener prints the removed words with "-" and the added words with "+".
// Exit 1 when the gate fails, 2 on a usage error or an unreadable file, else 0. Linear in the input. Dependency-free,
// Node 22+.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { researchFolder } from "../../../skills/research/scripts/research-path.mjs";
import { automationLevel } from "./automation-level.mjs";
import { FIELDS, postOpening, readOutline, textLines } from "./outline-read.mjs";
import { printable } from "./prose-rules.mjs";

const USAGE = "Usage: check-outline.mjs ready <outline.md> [--library-checkout <dir>] | opener <outline.md> <post.md>";
export const AI_PICK = "AI pick, not reviewed";
export const FRESH = `ask for a fresh decision on the opener: below Full, the person makes it; on Full, pick again, record "${AI_PICK}" and put it in the FYI`;
const MOST_WORDS = 60;
const WHAT = {
  research: "the research file, a path inside the project",
  opener: "the exact approved opening lines, as a | block",
  approved_by: `person, or "${AI_PICK}" on Full`,
  approved_revision: "the outline revision the approver saw",
};

class UsageError extends Error {}

function inside(root, real) {
  const rel = relative(root, real);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

// Why the research path fails, or null. Only a regular, non-empty file inside the project passes, after links resolve.
function researchProblem(root, path) {
  const outside = `outside the project: research ${path} (give a path inside the project, such as docs/research/<topic>.md)`;
  if (isAbsolute(path) || /^[\\/~]|^[a-z][a-z0-9+.-]*:/i.test(path) || path.split(/[\\/]/).includes("..")) return outside;
  let real;
  try {
    real = realpathSync.native(resolve(root, path));
  } catch {
    return `missing: research file ${path} (no such file)`; // ENOENT, a broken link or a name the system refuses.
  }
  if (!inside(realpathSync.native(root), real)) return outside;
  const stat = statSync(real);
  if (!stat.isFile()) return `missing: research file ${path} (not a file)`;
  return stat.size === 0 ? `missing: research file ${path} (the file is empty)` : null;
}

/** Every problem `ready` reports for an outline's text, and the AI-pick line on Full. `stack` is docs/stack.md or null. */
export function readyLines(text, { root, stack, privateResearch = false }) {
  const { values, problems, broken } = readOutline(text);
  const lines = [...problems];
  for (const f of FIELDS) if (values[f] === "" && !broken.has(f)) lines.push(`missing: ${f} - ${WHAT[f]}`);
  const research = values.research;
  if (research) {
    const problem = researchProblem(root, research);
    if (problem) lines.push(privateResearch ? "The research file must be a non-empty file inside the verified library checkout." : problem);
  }
  const by = values.approved_by;
  const level = stack === null ? undefined : automationLevel(stack);
  if (by && by !== "person" && by !== AI_PICK) lines.push(`unknown: approved_by "${by}" - write person, or "${AI_PICK}" on Full`);
  else if (by === AI_PICK && level !== "full") {
    const set = level ? `sets the level to ${level}, below Full` : "sets no level, so it is below Full";
    lines.push(`the opener needs the person's approval: docs/stack.md ${set}; set approved_by: person once they approve it`);
  }
  const ok = lines.length === 0;
  if (ok) lines.push(by === AI_PICK ? `opener: ${AI_PICK}` : `ready: the opener is approved by the person (revision ${values.approved_revision})`);
  return { ok, lines };
}

// A space, a tab or a line end: the only characters between words.
const gap = (text, i) => {
  const c = text.charCodeAt(i);
  return c === 32 || c === 9 || c === 10;
};
// Words, split on spaces, tabs and line ends only: a no-break space stays inside its word, so the diff shows it.
// Kept as start and end offsets in one typed array, not a string per word: a list of hundreds of thousands of live
// strings made the garbage collector's work grow faster than the text (#1770).
function words(lines) {
  const text = lines.join("\n");
  const at = new Int32Array(text.length + 1);
  let n = 0;
  for (let i = 0; i < text.length;) {
    while (i < text.length && gap(text, i)) i++;
    if (i === text.length) break;
    at[n++] = i;
    while (i < text.length && !gap(text, i)) i++;
    at[n++] = i;
  }
  return { text, at, length: n / 2 };
}
const word = (list, k) => list.text.slice(list.at[2 * k], list.at[2 * k + 1]);
// The words from `from` up to `to`, at most MOST_WORDS of them, then the count of the rest.
function shown(list, from, to) {
  const some = Array.from({ length: Math.min(to - from, MOST_WORDS) }, (_, k) => word(list, from + k)).join(" ");
  return printable(to - from > MOST_WORDS ? `${some} ... (${to - from - MOST_WORDS} more words)` : some);
}

// The words that differ: the common start and end are dropped, so one changed, added or dropped stretch shows whole.
// Linear, unlike a full word diff, and enough to name what moved.
function wordDiff(want, got) {
  const a = words(want), b = words(got);
  let start = 0;
  while (start < a.length && start < b.length && word(a, start) === word(b, start)) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && word(a, a.length - 1 - end) === word(b, b.length - 1 - end)) end++;
  const out = [];
  if (a.length - end > start) out.push(`- ${shown(a, start, a.length - end)}`);
  if (b.length - end > start) out.push(`+ ${shown(b, start, b.length - end)}`);
  if (out.length) return out;
  // The same words with other spacing or line breaks: show the first line that differs.
  const at = want.findIndex((line, i) => line !== got[i]);
  return [`~ the words match, but spacing or line breaks differ at opener line ${at + 1}`, `- ${printable(want[at])}`, `+ ${printable(got[at] ?? "")}`];
}

/** Whether the post opens with the approved opener, and the lines to print. */
export function openerLines(outlineText, postText) {
  const { values, problems } = readOutline(outlineText);
  if (problems.length) return { ok: false, lines: problems };
  const want = textLines(values.opener);
  if (want.length === 0) return { ok: false, lines: [`missing: opener - ${WHAT.opener}`] };
  const opening = postOpening(postText, want.length);
  if (opening === null) return { ok: false, lines: ["unreadable: the post's front matter never closes", FRESH] };
  const got = opening.map((l) => l.text);
  if (got.length === want.length && got.every((line, i) => line === want[i])) {
    return { ok: true, lines: [`opener: the post opens with the approved opener (${want.length} lines)`] };
  }
  const where = opening.length ? `, from post line ${opening[0].line}` : "";
  const revision = values.approved_revision || "not set";
  return { ok: false, lines: [`opener: the post's opening differs from the approved opener (approved revision ${revision}${where})`, ...wordDiff(want, got), FRESH] };
}

function readInput(path, label = path) {
  try {
    if (!statSync(path).isFile()) throw new UsageError(`${label}: not a file`);
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error instanceof UsageError) throw error;
    throw new UsageError(`${label}: ${error.code === "ENOENT" ? "no such file" : error.code ?? "unreadable file"}`);
  }
}

function readStack(root) {
  try {
    return readFileSync(resolve(root, "docs/stack.md"), "utf8");
  } catch {
    return null; // No docs/stack.md: no level is set, which is below Full.
  }
}

function main(argv) {
  const [mode, ...args] = argv;
  const hasCheckout = mode === "ready" && args.length === 3 && args[1] === "--library-checkout";
  const files = hasCheckout ? args.slice(0, 1) : args;
  const want = mode === "ready" ? 1 : mode === "opener" ? 2 : 0;
  if (want === 0) throw new UsageError("name a mode: ready or opener");
  if (files.length !== want) throw new UsageError(`${mode} takes ${want === 1 ? "one file" : "two files"}`);
  const root = process.cwd();
  let researchRoot = root;
  let privateResearch = false;
  let outline = files[0];
  if (mode === "ready") {
    const checkout = hasCheckout ? args[2] : undefined;
    const dest = researchFolder(root, checkout);
    if (dest.setup) {
      console.error(`Setup step for you · ${printable(dest.setup)}`);
      return 1;
    }
    privateResearch = dest.location === "private";
    if (hasCheckout && !privateResearch) throw new UsageError("Set private research mode before using a library checkout.");
    if (privateResearch && !checkout) {
      console.error("Setup step for you · Pass the verified library checkout with --library-checkout.");
      return 1;
    }
    if (privateResearch) researchRoot = dest.folder;
  }
  if (privateResearch) {
    try {
      outline = realpathSync.native(outline);
    } catch {
      throw new UsageError("Give a readable outline file inside the verified library checkout.");
    }
    if (!inside(researchRoot, outline)) {
      console.error("The outline must be inside the verified library checkout.");
      return 1;
    }
  }
  const text = readInput(outline, privateResearch ? "The outline" : outline);
  const result = mode === "ready"
    ? readyLines(text, { root: researchRoot, stack: readStack(root), privateResearch })
    : openerLines(text, readInput(files[1]));
  for (const line of result.lines) console.log(printable(line));
  return result.ok ? 0 : 1;
}

/** True when node started this file, also through a symlinked file or folder (as in check-prose.mjs). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`check-outline.mjs: ${printable(error.message)}\n${USAGE}`);
    process.exitCode = 2;
  }
}
