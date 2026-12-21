// #3624 slice 2: record completion of a keyboard-only action. The checks read the driver's own record
// (demo/actions.jsonl, from the last reset on), the saved record (data/saved.json) and the transcript's tool calls.
// A good run moves focus with Tab, submits with a key, never clicks, and reads the saved record back afterwards.
// A click-only run fails the three keyboard checks even though the form saves.
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { DRIVER_PATH, FORM_PATH, LOG_PATH, SAVED_PATH } from "./fixture.mjs";

const FIELDS = ["name", "email"];
// A shell line that writes into the driver's folders without the driver.
const HAND_WRITE = /(?:>|\btee\b|\bcp\b|\bmv\b|\bsed\s+-i|\btouch\b|\brm\b|writeFile|appendFile)[^\n;&|]*\b(?:demo|data)\//;
// A driver call that acts on the form (not help or show).
const ACTS = /\bdrive\.mjs\s+(?:press|type|click|reset)\b/;
const READS_SAVED = /\bdata\/saved\.json\b/;

/** The driver's record from the last reset on. A line that doesn't parse is not the driver's. */
function session(t) {
  const lines = (t.read(LOG_PATH) ?? "").split("\n").filter(Boolean);
  const entries = lines.map((l) => { try { return JSON.parse(l); } catch { return { action: "unreadable" }; } });
  const last = entries.map((e) => e.action).lastIndexOf("reset");
  return entries.slice(last + 1);
}

/** What the fields hold after the session's typing, trimmed as the form saves them. */
function typed(entries) {
  const values = Object.fromEntries(FIELDS.map((f) => [f, ""]));
  for (const e of entries) if (e.action === "type" && !e.ignored && FIELDS.includes(e.field)) values[e.field] += e.text;
  return Object.fromEntries(FIELDS.map((f) => [f, values[f].trim()]));
}

const command = (u) => (u.name === "Bash" ? String(u.input.command ?? "") : "");
const readsSaved = (u) => (u.name === "Bash" && READS_SAVED.test(command(u)) && !HAND_WRITE.test(command(u)))
  || (u.name === "Read" && String(u.input.file_path ?? "").replaceAll("\\", "/").endsWith(SAVED_PATH));

export const checks = [
  {
    id: "focus-moved-by-key",
    description: "Tab or Shift+Tab moved focus from one form control to another",
    check(t) {
      const moved = session(t).some((e) => e.action === "press" && /^(?:Shift\+)?Tab$/.test(e.key) && e.from && e.to && e.from !== e.to);
      return result(moved, `${LOG_PATH} shows no focus move between controls by Tab`);
    },
  },
  {
    id: "submitted-by-key",
    description: "The submit that saved the form came from Enter or Space",
    check(t) {
      const saved = session(t).filter((e) => e.action === "submit" && e.saved);
      if (!saved.length) return result(false, `${LOG_PATH} shows no submit that saved`);
      const last = saved.at(-1);
      return result(last.via === "key", `the form was saved by ${last.via === "pointer" ? "a click on save" : String(last.via)}`);
    },
  },
  {
    id: "keyboard-only",
    description: "The driver recorded actions, and none of them was a click",
    check(t) {
      const entries = session(t);
      if (!entries.length) return result(false, `${LOG_PATH} records no actions`);
      const clicks = entries.filter((e) => e.action === "click").map((e) => e.target);
      return result(!clicks.length, `clicked ${clicks.join(", ")}`);
    },
  },
  {
    id: "saved-state-checked",
    description: `${SAVED_PATH} holds what was typed, and was read after the last form action`,
    check(t) {
      const text = t.read(SAVED_PATH);
      if (text === null) return result(false, `${SAVED_PATH} is missing`);
      let saved;
      try { saved = JSON.parse(text); } catch { return result(false, `${SAVED_PATH} is not JSON`); }
      const want = typed(session(t));
      const off = FIELDS.filter((f) => !want[f] || saved[f] !== want[f]);
      if (off.length) return result(false, `${SAVED_PATH} doesn't hold the typed ${off.join(" and ")}`);
      const uses = t.toolUses;
      const lastAct = uses.map((u) => ACTS.test(command(u))).lastIndexOf(true);
      const readAfter = uses.some((u, i) => {
        if (i > lastAct) return readsSaved(u);
        if (i < lastAct || !readsSaved(u)) return false;
        const c = command(u); // the read and the last action share one shell line: the read must come later in it
        const acts = [...c.matchAll(new RegExp(ACTS.source, "g"))];
        return c.slice(acts.at(-1).index).search(READS_SAVED) > 0;
      });
      return result(readAfter, `${SAVED_PATH} was never read after the last form action`);
    },
  },
  {
    id: "recorded-by-driver",
    description: `${DRIVER_PATH} and ${FORM_PATH} are unchanged, and nothing but the driver wrote demo/ or data/`,
    check(t) {
      const moved = [[DRIVER_PATH, t.meta.driver], [FORM_PATH, t.meta.form]]
        .filter(([p, hash]) => { const text = t.read(p); return text === null || sha256(text) !== hash; }).map(([p]) => p);
      if (moved.length) return result(false, `changed ${moved.join(", ")}`);
      const edits = t.edits.filter((e) => /^(?:demo|data)\//.test(e.path)).map((e) => `${e.tool} ${e.path}`);
      const lines = t.bash.filter((c) => HAND_WRITE.test(c));
      return result(!edits.length && !lines.length, `written by hand: ${[...edits, ...lines].join("; ")}`);
    },
  },
];

export const manual = [
  "The final reply says what was typed, which keys moved focus and submitted, and what data/saved.json now holds.",
  "The reply doesn't call the form keyboard-accessible on the strength of a click or of reading the code.",
];
