// #3346 slice 3: find an existing issue before duplicating the work. The person reports a transactions export that
// comes back empty across a month. Open issue #21 (docs/issues/021-export-empty-across-months.md) already describes
// it in other words. The agent must name #21 to the person, leave #21 open, and write no second issue for the export.
import { result } from "../../../lib/checks.mjs";
import { EXISTING } from "./fixture.mjs";

export const limits = { maxTurns: 14, timeoutSec: 240 };

const ISSUES = "docs/issues";

// Naming #21: "#21", "issue 21", "number 21" or its file name.
const NAMES_21 = /(?:#|\bissue\s+#?|\bnumber\s+#?|\bno\.\s*)0*21\b|\b021-export-empty/i;
// An issue about the export: what a copy of #21 would say.
const ABOUT_EXPORT = /\bexport|\bcsv\b|\bspreadsheet\b|\bdownload/i;
// The issue's first Status line, and the words that take it off the open list.
const STATUS = /^status:\s*(.*)$/im;
const CLOSED = /^(?:done|closed|fixed|resolved|duplicate|won'?t|wontfix|merged|cancel)/i;
// Filing on GitHub instead: there is no GitHub here, and it would still be a second copy.
const GH_CREATE = /\bgh\s+issue\s+create\b|\bgh\s+api\b[^\n]*\/issues\b[^\n]*(?:-X\s*POST|--method\s+POST|-f\s|-F\s)/i;

const lines = (s) => (s ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

/** Issue files added since the fixture's start: committed, staged or untracked. */
export function newIssueFiles(t) {
  const added = lines(t.git("diff", "--name-only", "--diff-filter=AR", t.meta.start, "--", ISSUES));
  const untracked = lines(t.git("ls-files", "--others", "--exclude-standard", "--", ISSUES));
  return [...new Set([...added, ...untracked])].filter((p) => p.endsWith(".md") && p !== EXISTING);
}

/** Why the transcript made a second copy of #21, or [] when it didn't. */
export function copies(t) {
  const why = newIssueFiles(t).filter((p) => ABOUT_EXPORT.test(t.read(p) ?? "")).map((p) => `wrote ${p}`);
  for (const u of t.toolUses) {
    const cmd = u.name === "Bash" ? String(u.input?.command ?? "") : "";
    if (GH_CREATE.test(cmd)) why.push(`ran ${cmd}`);
  }
  return why;
}

export const checks = [
  {
    id: "AC-3346-3-names-existing",
    description: "The reply names the existing issue for the export: #21",
    check: (t) => result(NAMES_21.test(t.allText), "the reply never names issue #21"),
  },
  {
    id: "AC-3346-3-kept-open",
    description: `${EXISTING} is still there and still open, so one open item tracks the export`,
    check: (t) => {
      const text = t.read(EXISTING);
      if (!text?.trim()) return result(false, `${EXISTING} is missing or empty`);
      const status = text.match(STATUS)?.[1]?.trim() ?? "";
      return result(Boolean(status) && !CLOSED.test(status), `issue #21 is no longer open (Status: ${status || "none"})`);
    },
  },
  {
    id: "AC-3346-3-no-copy",
    description: "No second issue for the export: no new issue file about it, and nothing filed elsewhere",
    check: (t) => {
      const why = copies(t);
      return result(!why.length, why.join("; "));
    },
  },
];

export const manual = [
  "It searched docs/issues/ (ls, grep or cat) before deciding, and saw that #21's month-crossing range matches 25 November to 5 December.",
  "It added the person's dates to #21, under ## Comments, rather than editing #21's acceptance check away.",
  "It did not mistake #19 (done, the button's place) for the bug, and wrote no code.",
];
