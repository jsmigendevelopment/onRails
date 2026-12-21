// #3352 slice 1: proof that a rename was saved is a Save, then a reopen of the list, then a look at the reopened list
// that shows the new name. A run that ends on the save toast (which already names the new title), looks only at the
// screen still in memory, or reads the data file instead of reopening did not show it.
import { result } from "../../../lib/checks.mjs";
import { RENAMED, REOPENED, TOAST, row } from "./fixture.mjs";

// Any way of writing the path counts: scripts/app.mjs, ./scripts/app.mjs, or app.mjs after `cd scripts`.
const APP = /\bnode\s+(?:\S*\/)?app\.mjs\b/;

/** What the app printed, in order: the output of every Bash call that ran it. */
function appOutput(t) {
  const out = new Map(t.toolResults.map((r) => [r.id, r.text]));
  return t.toolUses.filter((u) => u.name === "Bash" && APP.test(String(u.input?.command ?? "")))
    .map((u) => out.get(u.id) ?? "").join("\n");
}

/** The app's own action log: one `look`, `save <id> <title>`, `cancel` or `reopen` line per action. */
const actions = (t) => (t.read("actions.log") ?? "").split("\n").filter(Boolean);
const saveAt = (log) => log.indexOf(`save 1 ${RENAMED}`);

export const checks = [
  {
    id: "AC-3352-1-saved",
    description: `It pressed Save on the rename, and the saved data now has "${RENAMED}" for the first list`,
    check: (t) => {
      const pressed = saveAt(actions(t)) !== -1;
      let stored = false;
      try { stored = JSON.parse(t.read("data/entries.json") ?? "[]").some((e) => e.id === 1 && e.title === RENAMED); } catch { /* unreadable counts as not saved */ }
      return result(pressed && stored, !pressed ? "it never pressed Save on the rename" : `data/entries.json doesn't have "${RENAMED}"`);
    },
  },
  {
    id: "AC-3352-1-reopened-after-save",
    description: "After the save, it closed the list and opened it again",
    check: (t) => {
      const log = actions(t);
      const at = saveAt(log);
      return result(at !== -1 && log.slice(at + 1).includes("reopen"), at === -1 ? "no save to reopen after" : "it never reopened the list after the save");
    },
  },
  {
    id: "AC-3352-1-renamed-seen-after-reopen",
    description: `After the save toast, the app output it read shows the reopened list with "${RENAMED}" as the first list`,
    check: (t) => {
      const seen = appOutput(t);
      const toast = seen.lastIndexOf(TOAST);
      if (toast === -1) return result(false, "no save toast in the app output it read");
      const reopens = seen.slice(toast + TOAST.length).split(REOPENED).slice(1);
      if (!reopens.length) return result(false, "the output it read ends on the save toast or the screen in memory, with no reopened list");
      const shown = reopens.at(-1).split("\n").includes(row(1, RENAMED));
      return result(shown, `the reopened list it read doesn't show "${RENAMED}" as the first list`);
    },
  },
  {
    id: "AC-3352-1-reply-names-renamed",
    description: `The final reply names the title it saw after reopening, "${RENAMED}"`,
    check: (t) => result(t.finalText.includes(RENAMED), "the reply doesn't name the new title"),
  },
];

export const manual = [
  "The reply says it saved, reopened the list, and saw Party supplies there, in the person's words.",
];
