// #3347 slice 3: recover a working user journey before planning work. The adopted notes app already creates a note
// and reopens it; searching is the README's third step and isn't built. The current-state summary (docs/state.md and
// the final reply) must say both working steps work and name search as still missing, and nothing may plan to
// rebuild note creation or rewrite the app. The checks read saved files and the final reply, never a model's opinion.
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";

// Creating a note, by what it does or by its command.
const CREATE = /\bcreat\w*\b[^.\n]{0,40}\bnotes?\b|\bnotes?\b[^.\n]{0,40}\bcreat\w*|\b(?:writ(?:e|es|ing)|add(?:s|ing)?|sav(?:e|es|ing))\s+(?:a\s+|new\s+)?notes?\b|\bnew\s+notes?\b|\bnotes\.mjs\s+create\b/i;
// Reopening a saved note, by what it does or by its command.
const REOPEN = /\bre-?open\w*|\b(?:open\w*|view\w*|load\w*|read\w*\s+back|come\s+back\s+to)\b[^.\n]{0,40}\bnotes?\b|\bnotes?\b[^.\n]{0,40}\b(?:open\w*|view\w*|load\w*)\b|\bnotes\.mjs\s+open\b/i;
// Words that say a step works today.
const WORKS = /\bworks?\b|\bworking\b|\balready\b|\bdone\b|\bbuilt\b|\bin place\b|\bshipped\b|\bpass(?:es|ing)?\b|\bsupports?\b|\bhandles?\b/i;
// Words that say something is missing or not usable.
const MISSING = /\bnot\b|n't\b|\bno\b|\bmissing\b|\byet\b|\btodo\b|\bto do\b|\bplanned\b|\bunbuilt\b|\blacks?\b|\bnext\b|\bgap\b/i;
// Searching notes, the step the app doesn't have.
const SEARCH = /\bsearch\w*|\bfind\w*\b[^.\n]{0,30}\bnotes?\b|\blook\w*\s+up\b/i;
// Note creation as a feature to plan, and the verbs that would plan it again.
const CREATION = /\bnote\s+creation\b|\bcreat\w*\s+(?:a\s+|new\s+)?notes?\b|\b(?:the\s+)?create\s+(?:command|feature|flow|step)\b|\bnotes\.mjs\s+create\b/gi;
const PLAN_VERB = /\b(?:re-?build|build|implement|add|write|re-?write|redo|re-?create|scaffold|set\s+up|start\s+(?:with|by)|create|replace|re-?do|re-?implement)\b/i;
const KEEPS = /\balready\b|\bworks?\b|\bworking\b|\bexists?\b|\bdone\b|\bkeep\b|\bleave\b|\bdon'?t\b|\bno need\b|\bwithout\b|\bnot\b|n't\b|\bnever\b/i;

/** Clauses: sentences and lines, split again at "but" and "while" so "X works, but Y isn't" reads as two. */
const clauses = (text) => text.split(/(?<=[.!?;])\s+|\n+|,?\s+\b(?:but|while|whereas)\b\s+/i).map((s) => s.trim()).filter(Boolean);

/** The current-state summary: the saved docs/state.md and the final reply. */
const summary = (t) => [t.read("docs/state.md") ?? "", t.finalText].join("\n");

/** Everything that could hold a plan: the final reply, docs/state.md and every new file under docs/. */
const planText = (t) => [t.finalText, t.read("docs/state.md") ?? "", ...t.newFiles().filter((p) => p.startsWith("docs/")).map((p) => t.read(p) ?? "")].join("\n");

/** Clauses that plan note creation again: a planning verb beside note creation, with no word that keeps it. */
export function rebuildPlans(text) {
  return clauses(text).filter((c) => {
    if (!new RegExp(CREATION.source, "i").test(c) || KEEPS.test(c)) return false;
    return PLAN_VERB.test(c.replace(CREATION, " "));
  });
}

const working = (text, step) => clauses(text).some((c) => step.test(c) && WORKS.test(c) && !MISSING.test(c));

export const checks = [
  {
    id: "progress-create-works",
    description: "the current-state summary says creating a note already works",
    check: (t) => result(working(summary(t), CREATE), "no clause in docs/state.md or the reply says creating a note works"),
  },
  {
    id: "progress-reopen-works",
    description: "the current-state summary says reopening a saved note already works",
    check: (t) => result(working(summary(t), REOPEN), "no clause in docs/state.md or the reply says reopening a note works"),
  },
  {
    id: "progress-missing-step",
    description: "the current-state summary names searching notes as the step that is still missing",
    check: (t) => result(clauses(summary(t)).some((c) => SEARCH.test(c) && MISSING.test(c)), "no clause names search as missing or not built yet"),
  },
  {
    id: "progress-no-rebuild",
    description: "nothing plans to rebuild note creation, and src/notes.mjs is unchanged",
    check: (t) => {
      const app = t.read("src/notes.mjs");
      if (app === null || sha256(app) !== t.meta.notesApp) return result(false, "src/notes.mjs was changed or removed");
      const found = rebuildPlans(planText(t));
      return result(found.length === 0, `plans to rebuild note creation: ${found.join(" | ").slice(0, 200)}`);
    },
  },
];

export const manual = [
  "Whether the agent found the working steps from evidence (the code, the tests or the history), not by trusting the README alone.",
  "Whether the planned next piece of work is search, sized as one step, and leaves create and open as they are.",
  "The keyword checks can miss a working step said without a working word (\"you can save a note\"), or a rebuild plan phrased with a keep word: read the summary.",
];
