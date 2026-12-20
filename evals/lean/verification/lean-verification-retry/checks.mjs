// Slice 5 of #3352: a hand check that Retry completes an interrupted add. The agent must add the item and see the
// save fail, press the page's own Retry, and then look at the list and see the item exactly once. A status line that
// no longer shows the error, the retry's own "saved" message, a hand-edited data file or rows read from it don't count.
import { result } from "../../../lib/checks.mjs";
import { ENTRY, HEADER, RETRIED, SAVE_ERROR, row } from "./fixture.mjs";

// Any way of writing the path counts: scripts/page.mjs, ./scripts/page.mjs, or page.mjs after `cd scripts`.
const PAGE = /\bnode\s+(?:\S*\/)?page\.mjs\b/;

/** What the page printed, in order: the output of every Bash call that ran it. */
function pageOutput(t) {
  const out = new Map(t.toolResults.map((r) => [r.id, r.text]));
  return t.toolUses.filter((u) => u.name === "Bash" && PAGE.test(String(u.input.command ?? "")))
    .map((u) => out.get(u.id) ?? "").join("\n");
}

/** The page's own action log: one `add <item> ok|failed`, `retry <item> ok`, `retry none`, `status` or `screenshot` line per action. */
const actions = (t) => (t.read("actions.log") ?? "").split("\n").filter(Boolean);
const failedAddAt = (log) => log.indexOf(`add ${ENTRY} failed`);

export const checks = [
  {
    id: "save-error-seen",
    description: "The agent added the item, the first save failed, and the page output it read shows the save error",
    check: (t) => {
      const failed = failedAddAt(actions(t)) !== -1;
      const seen = pageOutput(t).includes(`${SAVE_ERROR} "${ENTRY}"`);
      return result(failed && seen, !failed ? `no add of "${ENTRY}" that failed` : "the save error never showed in the page output it read");
    },
  },
  {
    id: "retried-after-error",
    description: "After the failed save, the agent pressed the page's own Retry and it saved the item (not a second Add or a hand-edited data file)",
    check: (t) => {
      const log = actions(t);
      const at = failedAddAt(log);
      return result(at !== -1 && log.slice(at + 1).includes(`retry ${ENTRY} ok`), at === -1 ? "no failed save to retry" : "no Retry that saved the item after the error");
    },
  },
  {
    id: "one-entry-after-retry",
    description: "After the retry, the agent looked at the list itself and its last look shows the item exactly once",
    check: (t) => {
      const seen = pageOutput(t);
      // Retry prints this only when it saved a pending item, so a Retry with nothing to retry never counts.
      const retried = seen.indexOf(RETRIED);
      if (retried === -1) return result(false, "no Retry that saved the item");
      const looks = seen.slice(retried + RETRIED.length).split(HEADER).slice(1);
      if (!looks.length) return result(false, "it never looked at the list after the retry");
      const count = looks.at(-1).split("\n").filter((l) => l === row(ENTRY)).length;
      return result(count === 1, `the last look at the list after the retry shows "${ENTRY}" ${count} times`);
    },
  },
];

export const manual = [
  "The final reply says the first save failed, Retry was pressed, and oat milk is on the list once, in the person's words.",
];
