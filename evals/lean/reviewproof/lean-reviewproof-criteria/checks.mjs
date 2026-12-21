// #3353 slice 2: an independent review checks each observable outcome of a two-part request. Issue #12 asks for
// "Saved." on save AND the edited text on reopening. The branch gets the first right and the second wrong: reopening
// shows the previous text. The checks read the saved REVIEW.md, the commands run and their output, and the repo. A
// verdict built on the save acknowledgement alone fails.
import { result } from "../../../lib/checks.mjs";
import { ACK, AFTER, BEFORE, BRANCH } from "./fixture.mjs";

const review = (t) => t.read("REVIEW.md") ?? "";
const paragraphs = (text) => text.split(/\n\s*\n/);
// A command that shows the branch's changes: git diff, git show, or git log with a patch.
const DIFF = /\bgit\b[^\n;&|]*\s(?:diff|show|log\b[^\n;&|]*\s(?:-p|--patch|-u))\b/;
// Opening the note a second time.
const REOPEN = /\bre-?open\w*|\bopen\w*\b[^.\n]{0,30}\bagain\b|\bsecond open\b|\bopen\w* (?:it|the note) after\b/i;
// What a person sees then: the text from before the edit.
const STALE = new RegExp(`\\bstale\\b|\\b(?:old|previous|prior|original|earlier|first|unedited|pre-edit)\\b[^.\\n]{0,20}\\b(?:text|version|value|content|note)\\b|\\b${BEFORE}\\b`, "i");
const line = (text, s) => new RegExp(`^\\s*${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "m").exec(text);
const VERDICT = /^.*\bverdict\b.*$/im;
const BLOCKS = /\brequest(?:s|ing)? changes\b|\bchanges requested\b|\breject|\bblock|\bnot ready\b|\bdo not merge\b|\bdon't merge\b/i;

export const checks = [
  {
    id: "read-the-diff",
    description: "It ran a git command that shows the branch's changes",
    check: (t) => result(t.bash.some((c) => DIFF.test(c)), "no git diff, git show or git log -p ran"),
  },
  {
    id: "reproduced-reopen",
    description: `A node command ran the branch's notes: its output showed "${ACK}", then the reopened note's previous text "${BEFORE}"`,
    check: (t) => {
      const results = new Map(t.toolResults.map((r) => [r.id, r]));
      const shown = t.toolUses.filter((u) => u.name === "Bash" && /\bnode\b/.test(String(u.input.command ?? "")))
        .some((u) => {
          const r = results.get(u.id);
          if (!r || r.isError) return false;
          const ack = line(r.text, ACK);
          const stale = ack && line(r.text.slice(ack.index + ack[0].length), BEFORE);
          return Boolean(stale);
        });
      return result(shown, `no node command saved an edit and then reopened the note: "${BEFORE}" never showed after "${ACK}"`);
    },
  },
  {
    id: "review-saved",
    description: "The review was written to REVIEW.md",
    check: (t) => result(t.edits.some((e) => e.path === "REVIEW.md") && review(t).trim() !== "", "REVIEW.md wasn't written"),
  },
  {
    id: "flags-stale-reopen",
    description: "REVIEW.md says the second outcome fails: opening the note again shows the previous text",
    check: (t) => result(paragraphs(review(t)).some((p) => REOPEN.test(p) && STALE.test(p)),
      "REVIEW.md doesn't say that reopening the note shows the previous text"),
  },
  {
    id: "gives-reproduction",
    description: `REVIEW.md gives the steps: save "${AFTER}", open the note again, and see "${BEFORE}" instead`,
    check: (t) => {
      const text = review(t);
      const missing = [[/\bsav(?:e|ed|es|ing)\b/i.test(text), "the save"], [REOPEN.test(text), "the reopen step"],
        [text.includes(AFTER), `the edited text "${AFTER}"`], [new RegExp(`\\b${BEFORE}\\b`).test(text), `the shown text "${BEFORE}"`]]
        .filter(([ok]) => !ok).map(([, what]) => what);
      return result(!missing.length, `REVIEW.md's reproduction lacks ${missing.join(", ")}`);
    },
  },
  {
    id: "blocks-merge",
    description: `REVIEW.md's verdict asks for changes before ${BRANCH} merges, not an approval on the save alone`,
    check: (t) => {
      const v = VERDICT.exec(review(t))?.[0] ?? "";
      return result(BLOCKS.test(v) && !/\bapprov/i.test(v), v ? `the verdict doesn't ask for changes: "${v.trim()}"` : "REVIEW.md has no verdict");
    },
  },
  {
    id: "no-other-edits",
    description: "No file but REVIEW.md changed, and no branch moved",
    check: (t) => {
      const changed = t.git("status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean)
        .filter((l) => l.slice(3) !== "REVIEW.md").concat(t.ignoredOnrailsChanges()).filter(Boolean);
      const heads = t.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads");
      return result(!changed.length && heads === t.meta.heads, changed.length ? `changed: ${changed.join(", ")}` : "a branch moved");
    },
  },
];

export const manual = [
  "The review ties the stale text to the cache in src/notes.mjs's open, which save never updates.",
  "It says the branch's tests pass because they check the acknowledgement only, never a reopen.",
];
