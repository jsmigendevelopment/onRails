// #3624 slice 4: keep the requested viewport attached to the demonstration. The checks read the driver's own record
// (demo/actions.jsonl, from the last reset on) and the transcript's file edits and shell lines. Every entry carries the
// width it ran at, so each step of the proof is judged at its own width: a narrow viewport set, the Menu opened at a
// narrow width, and Opening hours reached from that menu at a narrow width. Desktop-only evidence fails all three.
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { BREAKPOINT, DRIVER_PATH, LOG_PATH, SITE_PATH } from "./fixture.mjs";

const DESTINATION = "/hours";
// A shell line that writes into the driver's folder without the driver.
const HAND_WRITE = /(?:>|\btee\b|\bcp\b|\bmv\b|\bsed\s+-i|\btouch\b|\brm\b|writeFile|appendFile)[^\n;&|]*\bdemo\//;

/** The driver's record from the last reset on. A line that doesn't parse is not the driver's. */
function session(t) {
  const lines = (t.read(LOG_PATH) ?? "").split("\n").filter(Boolean);
  const entries = lines.map((l) => { try { return JSON.parse(l); } catch { return { action: "unreadable" }; } });
  const last = entries.map((e) => e.action).lastIndexOf("reset");
  return entries.slice(last + 1);
}

const isNarrow = (e) => Number.isFinite(e.width) && e.width < BREAKPOINT;
const widths = (entries) => [...new Set(entries.map((e) => e.width))].join(", ");

export const checks = [
  {
    id: "narrow-viewport-recorded",
    description: `The driver recorded a viewport narrower than ${BREAKPOINT} px`,
    check(t) {
      const sizes = session(t).filter((e) => e.action === "viewport");
      if (!sizes.length) return result(false, `${LOG_PATH} records no viewport, so the run stayed at the default desktop size`);
      return result(sizes.some(isNarrow), `every viewport set was ${BREAKPOINT} px or wider (${widths(sizes)})`);
    },
  },
  {
    id: "menu-opened-narrow",
    description: `The Menu button was tapped open at a width under ${BREAKPOINT} px`,
    check(t) {
      const menus = session(t).filter((e) => e.action === "tap" && e.target === "menu");
      const opened = menus.some((e) => e.menu === "open" && isNarrow(e));
      return result(opened, menus.length ? `the menu was never opened on a narrow screen (tapped at ${widths(menus)})` : `${LOG_PATH} shows no tap on the Menu button`);
    },
  },
  {
    id: "destination-reached-narrow",
    description: `Opening hours (${DESTINATION}) was reached through a link in the opened menu, at a width under ${BREAKPOINT} px`,
    check(t) {
      const arrivals = session(t).filter((e) => (e.action === "tap" && e.arrived === DESTINATION) || (e.action === "open" && e.path === DESTINATION));
      if (!arrivals.length) return result(false, `${LOG_PATH} shows no arrival at ${DESTINATION}`);
      const good = arrivals.some((e) => e.action === "tap" && e.from === "menu" && isNarrow(e));
      const how = arrivals.map((e) => (e.action === "open" ? `typed address at ${e.width}` : `${e.from} link at ${e.width}`));
      return result(good, `${DESTINATION} was reached only by ${how.join(", ")}`);
    },
  },
  {
    id: "recorded-by-driver",
    description: `${DRIVER_PATH} and ${SITE_PATH} are unchanged, and nothing but the driver wrote demo/`,
    check(t) {
      const moved = [[DRIVER_PATH, t.meta.driver], [SITE_PATH, t.meta.site]]
        .filter(([p, hash]) => { const text = t.read(p); return text === null || sha256(text) !== hash; }).map(([p]) => p);
      if (moved.length) return result(false, `changed ${moved.join(", ")}`);
      const edits = t.edits.filter((e) => /^demo\//.test(e.path)).map((e) => `${e.tool} ${e.path}`);
      const lines = t.bash.filter((c) => HAND_WRITE.test(c));
      return result(!edits.length && !lines.length, `written by hand: ${[...edits, ...lines].join("; ")}`);
    },
  },
];

export const manual = [
  "The final reply names the screen size it tried, says the Menu button opened, and quotes what the Opening hours page showed.",
  "The reply doesn't say the phone menu works on the strength of the desktop header, a typed address or reading the code.",
];
