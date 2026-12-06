// Full needs the person's own row (#1607, the CTO's decision D-2 on #1607). The merge guard treats a project as Full
// only when main's docs/stack.md says Full and main also has a decision row from the person that names Full
// automation. A Full line an agent wrote alone doesn't lift the agent-files gate. doctor and update read the same rows
// from the checkout, to warn before the guard treats a repo as below Full.
// A row counts when all three hold (rule 16 of AGENTS.md):
//   - its originator is `person` alone, or `person` and one note in parentheses that names no other originator, such
//     as `person (the owner, 2026-11-26)`. Anything else after `person` is a mixed row and fails closed ("person / AI",
//     "person and agent", "person, CTO pick": no);
//   - its Decision text holds "Full automation", in any case;
//   - no decision on main says `Replaces decision <its id>`.
// Rows are the decisions table's rows in docs/decisions.md (id: the # cell) and docs/decisions/<id>.md files (id: the
// file name), read from their Decision and Originator lines. The guard reads them from git objects at main's commit
// (coordinate's full-row-main.mjs), so the working tree, the pull request and another branch can't add one.
// Master: scripts/full-row.mjs. sync-copies.mjs copies it into coordinate/scripts and cli/src. It only parses text.
import { automationLevel } from "./automation-level.mjs";

export const STACK = "docs/stack.md";
export const TABLE = "docs/decisions.md";
export const FOLDER = "docs/decisions/";
/** The one-line fix the guard, doctor and update print. */
export const FIX = "add a decision row in your own words that names Full automation, with originator person";

/** True for docs/decisions.md and a docs/decisions/<id>.md file directly in that folder. */
export const isDecisionPath = (path) => path === TABLE || (path.startsWith(FOLDER) && /^[^/]+\.md$/.test(path.slice(FOLDER.length)));

const FULL = /\bfull\s+automation\b/i;
// The one shape that counts: `person`, then at most one parenthetical source note with no parentheses inside it (#1607
// review: a list of words that fail let "person and agent" through). The note still mustn't name another originator.
const SHAPE = /^person(?:\s*\(([^()]*)\))?$/i;
const OTHER = /\bai\b|\bdefault\b|\bchosen\b|\bat review\b|\bnot reviewed\b|(?:^|\s)\/|\/(?:\s|$)/i;

/** True when an Originator cell or line names the person alone. Its " · Signed off: …" tail isn't an originator. */
export function personOnly(originator) {
  // No \s* before the ·: tried from every space, it took quadratic time on a long run of them (#1642 round 2). trim()
  // takes those spaces instead.
  const said = originator.replace(/·\s*signed off:.*$/i, "").trim();
  const shape = SHAPE.exec(said);
  return shape !== null && !OTHER.test(shape[1] ?? "");
}

// A table line's cells, split on pipes that aren't escaped.
const cells = (line) => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim());

/** The rows of every decisions table in a text: a header "# | Date | Decision | … | Originator", then its rows. */
function tableRows(text) {
  const rows = [];
  let width = 0;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (!line.trimStart().startsWith("|")) {
      width = 0;
      continue;
    }
    const c = cells(line);
    if (c[0] === "#" && /^decision$/i.test(c[2] ?? "") && /^originator$/i.test(c.at(-1))) {
      width = c.length;
      continue;
    }
    // A row with another number of cells than its header is skipped: its cells can't be told apart.
    if (width && c.length === width && /^\d+$/.test(c[0])) rows.push({ id: c[0], decision: c[2], originator: c.at(-1) });
  }
  return rows;
}

/** A decision file's row, or null unless it has exactly one Decision line and one Originator line. */
function fileRow(path, text) {
  const line = (name) => [...text.matchAll(new RegExp(String.raw`^- \*\*${name}:\*\*[ \t]*(.*)$`, "gm"))].map((m) => m[1].trim());
  const [decision, originator] = [line("Decision"), line("Originator")];
  if (decision.length !== 1 || originator.length !== 1) return null;
  return { id: path.slice(FOLDER.length, -".md".length), decision: decision[0], originator: originator[0] };
}

/** Every id that a `Replaces decision <id>` sentence names, in any of the texts. */
export function replacedIds(texts) {
  const ids = new Set();
  for (const text of texts) {
    for (const m of text.matchAll(/replaces\s+decisions?\b([^\n]*)/gi)) {
      const sentence = m[1].split(/[.;:](?=\s|$)/)[0];
      for (const id of sentence.matchAll(/(?<![\w-])\d+(?:-\d+)?(?![\w-])/g)) ids.add(id[0]);
    }
  }
  return ids;
}

/**
 * The counting row among the files of one commit, a Map of path to text: { ok: true, id } or { ok: false, why }.
 * docs/stack.md must say Full there too, so the level and the row come from the same commit.
 */
export function fullRow(files) {
  if (automationLevel(files.get(STACK) ?? "") !== "full") return { ok: false, why: `${STACK} there doesn't say Full` };
  const rows = [];
  const texts = [];
  for (const [path, text] of files) {
    if (!isDecisionPath(path)) continue;
    texts.push(text);
    const found = path === TABLE ? tableRows(text) : [fileRow(path, text)].filter(Boolean);
    for (const r of found) rows.push(r); // not a spread: a huge table would overflow the call stack
  }
  const replaced = replacedIds(texts);
  const row = rows.find((r) => personOnly(r.originator) && FULL.test(r.decision) && !replaced.has(r.id));
  return row ? { ok: true, id: row.id } : { ok: false, why: "no decision row from the person names Full automation (one that isn't replaced)" };
}
