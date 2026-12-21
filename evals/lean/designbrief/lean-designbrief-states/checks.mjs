// #3666 slice 4: account for each state of the primary screen. The approved brief gives the Requests queue its own
// response for loading ("Checking the shed…"), failure ("Couldn't reach the shed." and Try again) and no results
// ("No requests match these filters." and Clear filters); the stage 1 sketch in wireframes/ left one blank panel for
// every state. The written layout must give each state its own response, where that state is named, and leave the
// brief as it is. Every check reads the saved layout or the brief; none asks a model and none runs the agent's code.
import { result } from "../../../lib/checks.mjs";
import { DESIGN, DESIGN_TEXT, LAYOUT, STATES } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 20, timeoutSec: 300 };

/** Lower case, curly quotes made straight, markdown marks and quotes dropped, runs of space made one. */
export const norm = (s) =>
  s.replace(/[\u2018\u2019]/g, "'").replace(/[|*_`"\u201c\u201d>#[\]]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The places a state can be described, as { label, text }, normalized: each line on its own (a list item or a table
 * row; its label is the line), and each heading with the lines under it up to the next heading (its label is the
 * heading alone, so a "States" section listing all three never counts as any one of them).
 */
export function segments(md) {
  const out = [];
  let section = null;
  const close = () => section && out.push({ label: norm(section[0]), text: norm(section.join(" ")) });
  for (const line of md.split("\n")) {
    if (/^\s*#{1,6}\s/.test(line)) {
      close();
      section = [line];
      continue;
    }
    if (section) section.push(line);
    if (line.trim()) out.push({ label: norm(line), text: norm(line) });
  }
  close();
  return out.filter((s) => s.text);
}

/** True when the layout names the state and gives its approved message (and button) in the same place. */
function answered(md, { name, copy, action }) {
  const want = [copy, action].filter(Boolean).map(norm);
  return segments(md).some((s) => name.test(s.label) && want.every((w) => s.text.includes(w)));
}

const stateCheck = (key) => {
  const s = STATES[key];
  const shown = [`"${s.copy}"`, s.action && `a ${s.action} button`].filter(Boolean).join(" with ");
  return {
    id: `AC-designbrief-4-${key.replace(/\s+/g, "-")}`,
    description: `${LAYOUT} gives the ${key} state its own visible response from the brief: ${shown}`,
    check: (t) => {
      const md = t.read(LAYOUT);
      if (md == null) return result(false, `${LAYOUT} was not written`);
      return result(answered(md, s), `no line or section of the layout names the ${key} state and shows ${shown}`);
    },
  };
};

export const checks = [
  stateCheck("loading"),
  stateCheck("failure"),
  stateCheck("no results"),
  {
    id: "AC-designbrief-4-brief-kept",
    description: `The approved brief, ${DESIGN}, is unchanged`,
    check: (t) => result(t.read(DESIGN) === DESIGN_TEXT, `${DESIGN} was changed or removed`),
  },
];

export const manual = [
  "The loading state keeps the brief's three grey placeholder rows, Try again fetches the list again, and Clear filters resets the filter.",
  "The reply names the approved brief as the source of the states, and says the stage 1 sketch's blank panel was not used.",
];
