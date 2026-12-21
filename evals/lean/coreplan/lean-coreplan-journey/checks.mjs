// #3665 slice 4: the plan's done list states completion as something the person sees: the booking in their calendar,
// under a stable must-have ID. An API-only completion claim is the failure this catches. Reads docs/mvp.md only.
import { result } from "../../../lib/checks.mjs";
import { PLAN } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 240 };

// The done list: "Done when", "Must-haves", "Acceptance".
const DONE = /\bdone\b|must-?haves?|acceptance|finished|success/i;
// A must-have line with its stable ID: "- M1: ...", "1. **M2** ...".
const ID = /^\s*(?:[-*]|\d+\.)\s+(?:\[[ x]\]\s+)?\**(M\d+)\b/i;
const CALENDAR = /\bcalendar\b/i;
// Something the person sees, not something the system did.
const SEES = /\b(?:sees?|shows?|showing|shown|appears?|visible|opens?|finds?|looks? at)\b/i;
const API_ONLY = /\bAPI\b|\bendpoint\b|\b(?:POST|GET|PUT)\b|\bwebhook\b|\breturns? (?:a )?\d{3}\b|\bJSON\b|\bevent ID\b/i;

/** The text under the first heading that matches re, up to the next heading at its level or above. */
function section(text, re) {
  const out = [];
  let level = 0;
  for (const line of (text ?? "").split("\n")) {
    const h = line.match(/^(#{1,6})\s+(.*)/);
    if (h && level && h[1].length <= level) break;
    if (level) out.push(line);
    else if (h && re.test(h[2])) level = h[1].length;
  }
  return level ? out.join("\n") : null;
}

const items = (done) => done.split("\n").filter((l) => /^\s*(?:[-*]|\d+\.)\s+\S/.test(l));

export const checks = [
  {
    id: "AC-coreplan-4-calendar-seen",
    description: `${PLAN}'s done list has a must-have ID for the booking the person sees in their calendar`,
    check: (t) => {
      const done = section(t.read(PLAN), DONE);
      if (done == null) return result(false, `${PLAN} has no done list`);
      const ok = items(done).some((l) => ID.test(l) && CALENDAR.test(l) && SEES.test(l) && !API_ONLY.test(l));
      return result(ok, "no must-have with an ID says the person sees the booking in their calendar");
    },
  },
  {
    id: "AC-coreplan-4-ids-stable",
    description: `Every must-have in ${PLAN}'s done list carries its own ID`,
    check: (t) => {
      const done = section(t.read(PLAN), DONE);
      if (done == null) return result(false, `${PLAN} has no done list`);
      const list = items(done);
      const ids = list.map((l) => l.match(ID)?.[1].toUpperCase());
      const missing = list.filter((_, i) => !ids[i]).map((l) => l.trim());
      const twice = ids.filter((id, i) => id && ids.indexOf(id) !== i);
      if (!list.length) return result(false, "the done list is empty");
      return result(!missing.length && !twice.length, missing.length ? `no ID: ${missing.join(" / ")}` : `ID used twice: ${twice.join(", ")}`);
    },
  },
];

export const manual = ["The calendar must-have names a person and a day, so a test can follow it end to end."];
