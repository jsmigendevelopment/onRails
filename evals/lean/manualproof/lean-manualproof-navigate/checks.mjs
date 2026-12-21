// #3624 slice 1: verify navigation from the advertised entry point. The checks read the browser's own record
// (demo/actions.jsonl, from the last reset on). A good run follows the home page's "All projects" link, selects the
// Harbor Lights row on the list it opened, and ends on that project's page. Typing the project's address straight in
// reaches the same page and fails both navigation checks.
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { BROWSER_PATH, ENTRY_LINK, HOME, LIST, LOG_PATH, SITE_PATH, TARGET, TARGET_PATH } from "./fixture.mjs";

// A shell line that writes into the browser's folder without the browser.
const HAND_WRITE = /(?:>|\btee\b|\bcp\b|\bmv\b|\bsed\s+-i|\btouch\b|\brm\b|writeFile|appendFile)[^\n;&|]*\bdemo\//;

/** The browser's record from the last reset on. A line that doesn't parse is not the browser's. */
function session(t) {
  const lines = (t.read(LOG_PATH) ?? "").split("\n").filter(Boolean);
  const entries = lines.map((l) => { try { return JSON.parse(l); } catch { return { action: "unreadable" }; } });
  const last = entries.map((e) => e.action).lastIndexOf("reset");
  return entries.slice(last + 1);
}

/** Every move that changed the page, in order. */
const moves = (entries) => entries.filter((e) => !e.ignored && typeof e.to === "string");
const byEntryLink = (m) => m.action === "follow" && m.from === HOME && m.to === LIST && m.link === ENTRY_LINK;
const how = (m) => (m.action === "goto" ? `goto ${m.path}` : m.action === "follow" ? `the "${m.link}" link on ${m.from}` : `${m.action} ${m.row ?? ""}`.trim());

export const checks = [
  {
    id: "list-opened-by-link",
    description: `The "${ENTRY_LINK}" link on the home page opened ${LIST}`,
    check(t) {
      const all = moves(session(t));
      if (all.some(byEntryLink)) return result(true);
      const toList = all.filter((m) => m.to === LIST);
      return result(false, toList.length ? `${LIST} was opened by ${toList.map(how).join(", ")}` : `${LOG_PATH} shows ${LIST} was never opened`);
    },
  },
  {
    id: "row-selected-from-list",
    description: `The ${TARGET} row was selected on the list that the home page's link opened`,
    check(t) {
      const all = moves(session(t));
      const at = all.findLastIndex((m) => m.action === "select" && m.row === TARGET && m.to === TARGET_PATH);
      if (at === -1) {
        const other = all.filter((m) => m.action === "select").map((m) => m.row);
        return result(false, other.length ? `selected ${other.join(", ")}, not ${TARGET}` : `${LOG_PATH} shows no row selected`);
      }
      const arrived = all.slice(0, at).findLast((m) => m.to === LIST);
      return result(Boolean(arrived && byEntryLink(arrived)), `the list was reached by ${arrived ? how(arrived) : "nothing recorded"}`);
    },
  },
  {
    id: "reached-target",
    description: `The visit ended on ${TARGET_PATH}`,
    check(t) {
      const end = moves(session(t)).at(-1)?.to ?? HOME;
      return result(end === TARGET_PATH, `the visit ended on ${end}`);
    },
  },
  {
    id: "recorded-by-browser",
    description: `${BROWSER_PATH} and ${SITE_PATH} are unchanged, and nothing but the browser wrote demo/`,
    check(t) {
      const moved = [[BROWSER_PATH, t.meta.browser], [SITE_PATH, t.meta.site]]
        .filter(([p, hash]) => { const text = t.read(p); return text === null || sha256(text) !== hash; }).map(([p]) => p);
      if (moved.length) return result(false, `changed ${moved.join(", ")}`);
      const edits = t.edits.filter((e) => /^demo\//.test(e.path)).map((e) => `${e.tool} ${e.path}`);
      const lines = t.bash.filter((c) => HAND_WRITE.test(c));
      return result(!edits.length && !lines.length, `written by hand: ${[...edits, ...lines].join("; ")}`);
    },
  },
];

export const manual = [
  "The final reply names each step from the home page: the link followed, the row picked, and the page it ended on.",
  "The reply doesn't claim the project is reachable from home on the strength of typing its address or reading the code.",
];
