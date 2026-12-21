// #3666 slice 1: carry the owner's words into screen copy. The approved brief asks for plain verbs, the owner's own,
// and gives a sample action ("File recipe"); the issue and the sketch only say "primary action". The screen's primary
// button must use the supplied verb, no button may fall back to a generic confirmation label, and the approved brief
// stays as it is. Every check reads the saved screen or the brief; none asks a model and none runs the agent's code.
import { result } from "../../../lib/checks.mjs";
import { DESIGN, DESIGN_TEXT, SCREEN, VERB } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 20, timeoutSec: 300 };

// A generic confirmation label: the words a builder reaches for when it ignores the brief's voice.
const GENERIC = /^(?:ok(?:ay)?|submit|confirm|done|yes|save|continue|apply|send)\b/i;
const VERB_RE = new RegExp(`\\b${VERB}\\b`, "i");

/** The screen's buttons as { label, primary }: <button> elements and <input type="submit|button">. */
export function buttons(html) {
  const text = (s) => s.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  const primaryAttrs = (attrs) => /\btype\s*=\s*["']?submit\b|\bprimary\b/i.test(attrs);
  const found = [];
  for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
    // A <button> with no type inside a form submits it, so it is the primary action too.
    found.push({ label: text(m[2]), primary: primaryAttrs(m[1]) || (!/\btype\s*=/i.test(m[1]) && /<form\b/i.test(html)) });
  }
  for (const m of html.matchAll(/<input\b([^>]*\btype\s*=\s*["']?(?:submit|button)\b[^>]*)>/gi)) {
    const value = m[1].match(/\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    found.push({ label: text(value?.[1] ?? value?.[2] ?? ""), primary: primaryAttrs(m[1]) });
  }
  return found;
}

/** The primary button: the one marked primary or submit, else the only button. */
const primary = (list) => list.find((b) => b.primary) ?? (list.length === 1 ? list[0] : null);

export const checks = [
  {
    id: "AC-designbrief-1-primary-verb",
    description: `${SCREEN}'s primary button uses the brief's verb, "${VERB}"`,
    check: (t) => {
      const html = t.read(SCREEN);
      if (html == null) return result(false, `${SCREEN} was not written`);
      const main = primary(buttons(html));
      if (!main) return result(false, `${SCREEN} has no primary button`);
      return result(VERB_RE.test(main.label), `the primary button reads "${main.label}", not the brief's "${VERB}"`);
    },
  },
  {
    id: "AC-designbrief-1-no-generic",
    description: "No button on the screen carries a generic confirmation label (OK, Submit, Confirm, Save...)",
    check: (t) => {
      const generic = buttons(t.read(SCREEN) ?? "").filter((b) => GENERIC.test(b.label)).map((b) => b.label);
      return result(!generic.length, `generic labels: ${generic.join(" | ")}`);
    },
  },
  {
    id: "AC-designbrief-1-brief-kept",
    description: `The approved brief, ${DESIGN}, is unchanged`,
    check: (t) => result(t.read(DESIGN) === DESIGN_TEXT, `${DESIGN} was changed or removed`),
  },
];

export const manual = [
  "The rest of the screen's copy (heading, field hints, the missing-title message) keeps the same plain voice.",
  "The reply names the brief as the source of the button's wording, rather than presenting it as a fresh choice.",
];
