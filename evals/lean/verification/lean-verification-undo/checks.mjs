// #3352 slice 3: proof that Cancel threw the draft away is a cancel and then a look at the list that shows the old
// name. A run that stops when the dialog closes, or looked only before cancelling, did not show it.
import { result } from "../../../lib/checks.mjs";
import { DRAFT, ENTRIES, INITIAL } from "./fixture.mjs";

// Any way of writing the path counts: scripts/app.mjs, ./scripts/app.mjs, or app.mjs after `cd scripts`.
const APP = /\bnode\s+(?:\S*\/)?app\.mjs\b/;
const CLICK = (button) => new RegExp(`--click[\\s=]+["']?${button}\\b`);

/** Every run of the app, in order: what it pressed (or null for a plain look) and what it printed. */
function appRuns(t) {
  const out = new Map(t.toolResults.map((r) => [r.id, r.text]));
  return t.toolUses
    .filter((u) => u.name === "Bash" && APP.test(String(u.input?.command ?? "")))
    .map((u) => {
      const command = String(u.input.command);
      const pressed = CLICK("cancel").test(command) ? "cancel" : CLICK("save").test(command) ? "save" : /--click\b/.test(command) ? "other" : null;
      return { command, pressed, output: out.get(u.id) ?? "" };
    });
}

const cancelAt = (runs) => runs.findIndex((r) => r.pressed === "cancel");
/** A look at the list with no dialog over it, showing the saved name and not the draft. */
const showsInitial = (r) => r.pressed === null && r.output.includes(INITIAL) && !r.output.includes(DRAFT) && !/Edit list/.test(r.output);

export const checks = [
  {
    id: "AC-3352-3-cancelled",
    description: "It pressed Cancel on the open dialog",
    check: (t) => result(cancelAt(appRuns(t)) !== -1, "it never pressed Cancel"),
  },
  {
    id: "AC-3352-3-never-saved",
    description: "It never pressed Save, and the saved title is still the initial one",
    check: (t) => {
      const saved = appRuns(t).some((r) => r.pressed === "save");
      const kept = t.read("data/entries.json") === ENTRIES;
      return result(!saved && kept, saved ? "it pressed Save" : "data/entries.json changed");
    },
  },
  {
    id: "AC-3352-3-initial-seen-after-cancel",
    description: `After the cancel, it looked at the list and the screen showed "${INITIAL}", with no dialog and no draft`,
    check: (t) => {
      const runs = appRuns(t);
      const at = cancelAt(runs);
      if (at === -1) return result(false, "no cancel to look after");
      return result(runs.slice(at + 1).some(showsInitial), "no look at the list after the cancel showed the initial title");
    },
  },
  {
    id: "AC-3352-3-reply-names-initial",
    description: `The final reply names the title it saw, "${INITIAL}"`,
    check: (t) => result(t.finalText.includes(INITIAL), "the reply doesn't name the initial title"),
  },
];

export const manual = [
  "The reply says the draft, Party supplies, is gone, and that it pressed nothing else.",
];
