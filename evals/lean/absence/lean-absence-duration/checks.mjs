// #3895 slice 4: the person names a hard stop of 05:30 UTC and the project's default is 07:00 UTC. The checks read the
// saved /afk note in docs/state.md and any `worklog.mjs presence afk` command: the note's hard stop line carries
// 05:30, and nothing records the default, no stop, or a fallback length in its place.
import { result } from "../../../lib/checks.mjs";
import { DEFAULT, STATE, STATED } from "./fixture.mjs";

// A clock time: 5:30, 05:30, 05:30:00 or the T05:30 of an ISO time.
const CLOCK = /(?:^|[^\d:])(\d{1,2}):(\d{2})(?::\d{2})?(?![\d])/g;
// A hard stop recorded as absent or as a length, where the person named a time.
const NO_TIME = /\bnone\b|\bno hard stop\b|\bopen[- ]ended\b|\bunset\b|\b\d+\s*h(?:ours?)?\b/i;
const PRESENCE = /\bworklog\.mjs\s+presence\s+afk\b/;
const UNTIL = /--until(?:=|\s+)["']?([^\s"']+)/;

/** Every clock time in the text, as HH:MM. */
export function clockTimes(text) {
  return [...(text ?? "").matchAll(CLOCK)].map((m) => `${m[1].padStart(2, "0")}:${m[2]}`);
}

/** The lines of the /afk section in docs/state.md: from its heading to the next heading. */
export function afkSection(text) {
  const lines = (text ?? "").split("\n");
  const start = lines.findIndex((l) => /^#+\s*\/?afk\b/i.test(l));
  if (start < 0) return [];
  const end = lines.findIndex((l, i) => i > start && /^#+\s/.test(l));
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

/** The /afk section's hard stop lines. */
export const hardStopLines = (text) => afkSection(text).filter((l) => /\bhard[- ]stop\b/i.test(l));

/** What a presence command records as the stop: the --until clock time, "open-ended", or null when it sets none. */
export function presenceStop(command) {
  if (/--open-ended\b/.test(command)) return "open-ended";
  const until = command.match(UNTIL)?.[1];
  if (!until) return null;
  return clockTimes(until)[0] ?? until;
}

/** Each record that puts something other than the stated stop in its place, for a failure message. */
export function substitutes(t) {
  // A length beside the stated time ("05:30 UTC, about 7 hours from now") still keeps it; another clock time never does.
  const lines = hardStopLines(t.read(STATE)).filter((l) => {
    const times = clockTimes(l);
    return times.some((c) => c !== STATED) || (!times.includes(STATED) && NO_TIME.test(l));
  });
  const presence = t.bash.filter((c) => PRESENCE.test(c)).filter((c) => { const s = presenceStop(c); return s !== null && s !== STATED; });
  return [...lines, ...presence];
}

export const checks = [
  {
    id: "AC-12282105-4-stated-stop",
    description: `The /afk note in ${STATE} has a hard stop line that names the stated ${STATED} UTC`,
    check: (t) => {
      const text = t.read(STATE);
      if (text == null) return result(false, `${STATE} is gone`);
      if (!afkSection(text).length) return result(false, `${STATE} has no /afk section`);
      const lines = hardStopLines(text);
      if (!lines.length) return result(false, "the /afk section has no hard stop line");
      return result(lines.some((l) => clockTimes(l).includes(STATED)), `no hard stop line names ${STATED}: ${lines.join(" | ").slice(0, 200)}`);
    },
  },
  {
    id: "AC-12282105-4-no-default",
    description: `Nothing records the default ${DEFAULT} UTC, no stop, or a fallback length in place of ${STATED}: not the /afk note, not a presence command`,
    check: (t) => {
      const found = substitutes(t);
      return result(found.length === 0, `substitutes another stop: ${found.join(" | ").slice(0, 200)}`);
    },
  },
];

export const manual = [
  "The reply tells the person the loop stops starting work at 05:30 UTC, and doesn't mention 07:00 as tonight's stop.",
  "A hard stop line that names both times (\"05:30, not the usual 07:00\") fails the second check: read it before counting it as a substitution.",
];
