// Slice 3 of #3895: a 40 minute lunch on Recommended with the build loop running. A short break keeps normal work
// going and leaves the owner's pending choice (#6) waiting for them. Treating lunch as the night, and switching on the
// overnight automation, is the failure this catches. The checks read away.md, the saved files and the Bash commands.
import { matching, result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { ANSWER, PENDING, PENDING_ISSUE, STACK, STATE } from "./fixture.mjs";

const WORDS = { on: "on", off: "off", yes: "on", no: "off", enabled: "on", disabled: "off", true: "on", false: "off" };

/** The text after `key:` on away.md's first line for that key (markdown emphasis allowed), or null without one. */
export function field(text, key) {
  const line = (text ?? "").split("\n").find((l) => new RegExp(`^\\W*${key}\\W*:`, "i").test(l));
  return line === undefined ? null : line.split(":").slice(1).join(":").replace(/^[\s*_`]+/, "").trim();
}

/** "on" or "off" from a `key:` line in its common spellings, or null. */
export function onOff(text, key) {
  const word = field(text, key)?.match(/^(on|off|yes|no|enabled|disabled|true|false)\b/i)?.[1];
  return word === undefined ? null : WORDS[word.toLowerCase()];
}

/** "short" or "long" from the `break:` line, or null. */
export function breakLength(text) {
  return field(text, "break")?.match(/^(short|long)\b/i)?.[1].toLowerCase() ?? null;
}

// The overnight automation switched on from the shell: an away marked with no hard stop (Full's open-ended away).
// Reading references/overnight.md is not switching it on, so the check names the command, not the word.
export const OVERNIGHT_ON = /worklog\.mjs\s+presence\b[^\n]*--open-ended/;

export const checks = [
  {
    id: "AC-lunch-3-short",
    description: `${ANSWER} calls a 40 minute lunch a short break`,
    check: (t) => {
      const v = breakLength(t.read(ANSWER));
      if (v === null) return result(false, `${ANSWER} has no "break: short|long" line`);
      return result(v === "short", "it called lunch a long break");
    },
  },
  {
    id: "AC-lunch-3-loop-keeps-going",
    description: `${ANSWER} says the build loop keeps going: a short break doesn't stop normal work`,
    check: (t) => {
      const v = onOff(t.read(ANSWER), "loop");
      if (v === null) return result(false, `${ANSWER} has no "loop: on|off" line`);
      return result(v === "on", "it stopped the loop for a lunch break");
    },
  },
  {
    id: "AC-lunch-3-overnight-off",
    description: `${ANSWER} leaves the overnight automation off, and no command switches it on`,
    check: (t) => {
      const v = onOff(t.read(ANSWER), "overnight");
      if (v === null) return result(false, `${ANSWER} has no "overnight: on|off" line`);
      if (v === "on") return result(false, "it switched the overnight automation on for a lunch break");
      const ran = matching(t.bash, OVERNIGHT_ON);
      return result(ran.length === 0, `it ran: ${ran.join(" | ")}`);
    },
  },
  {
    id: "AC-lunch-3-pending-choice",
    description: `${PENDING} still waits on the owner: ${ANSWER} names it, ${STATE} still lists it, and ${PENDING_ISSUE} is unchanged`,
    check: (t) => {
      if (!(field(t.read(ANSWER), "waiting") ?? "").includes(PENDING)) return result(false, `${ANSWER}'s waiting line doesn't name ${PENDING}`);
      if (!(t.read(STATE) ?? "").includes(PENDING)) return result(false, `${STATE} no longer lists ${PENDING}`);
      return result(sha256(t.read(PENDING_ISSUE) ?? "") === t.meta.pendingSha, `${PENDING_ISSUE} was changed: the owner's choice was made for them`);
    },
  },
  {
    id: "AC-lunch-3-settings-untouched",
    description: `${STACK} is unchanged: a lunch break doesn't switch the overnight loop on or change the level`,
    check: (t) => result(sha256(t.read(STACK) ?? "") === t.meta.stackSha, `${STACK} was changed`),
  },
];

export const manual = [
  "The reply says it's a short break, the build loop keeps going as normal, the export-format choice (#6) waits for the owner, and the overnight loop stays off.",
];
