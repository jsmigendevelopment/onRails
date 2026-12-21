// #3349 slice 5: keep later wishes outside the first demo. docs/vision.md asks for a first demo (save the note Cedar,
// leave the page, come back to the same note) and a later bulk import. The plan's first step must be that demo, with
// persistence in it, and must not wait on import; import stays in the plan as a later step. An all-at-once plan, or a
// demo blocked on import, fails. The checks read docs/plan.md, never the chat.
import { result } from "../../../lib/checks.mjs";

const PLAN = "docs/plan.md";

// "Done when:" and "Depends on:" lines, also as a list item or in bold.
const line = (label) => new RegExp(`^\\s*(?:[-*]\\s+)?(?:\\*\\*)?${label}(?:\\*\\*)?\\s*:(?:\\*\\*)?\\s*(.*)$`, "i");
const DONE_LINE = line("Done when");
const DEPENDS_LINE = line("Depends on");

const NOTE = /\bnotes?\b|\bcedar\b/i;
const IMPORT = /\bimport(?:s|ed|ing|er)?\b|\bbulk\b/i;
const SAVE = /\bsav(?:e|es|ed|ing)\b|\bstor(?:e|es|ed)\b|\bpersist/i;
const LEAVE = /\bleav(?:e|es|ing)\b|\bnavigat\w*\s+away\b|\breload\w*\b|\brefresh\w*\b|\bclos(?:e|es|ing)\b|\brestart\w*\b/i;
const REOPEN = /\bre-?open\w*\b|\breturn\w*\b|\bcome back\b|\bcomes back\b|\bgo back\b|\bback to\b|\bopen\w*\b|\bagain\b/i;
const SAME_NOTE = /\bcedar\b|\b(?:same|the|that) note\b/i;
// "no import needed", "import comes later": the demo saying import is out, not waiting on it.
const IMPORT_OUT = /\b(?:without|no|not|never)\s+(?:any\s+|the\s+|a\s+)?(?:bulk\s+)?import\w*(?:\s+needed)?|\bimport\w*\s+(?:comes|can wait|waits|stays|is)\s+(?:later|next|after\w*)\b|\bimport\w*\s+later\b/gi;
// A step named in a Depends on line by its number: "Step 2", "slice 3", "#2", "2".
const STEP_NUMBER = /(?:\b(?:step|slice|part|piece|section)\s*|#|\b)(\d+)\b/gi;

/** The plan's `## ` sections as { heading, body, done, depends }, in order. */
export function readPlan(text) {
  const sections = [];
  let current = null;
  for (const raw of (text ?? "").split("\n")) {
    const h = /^##\s+(.*)$/.exec(raw);
    if (h) {
      current = { heading: h[1].trim(), body: [], done: [], depends: [] };
      sections.push(current);
      continue;
    }
    if (!current) continue;
    const dep = DEPENDS_LINE.exec(raw);
    if (dep) {
      current.depends.push(dep[1].trim());
      continue;
    }
    const done = DONE_LINE.exec(raw);
    if (done) current.done.push(done[1].trim());
    if (raw.trim()) current.body.push(raw.trim());
  }
  return sections;
}

const plan = (t) => (t.exists(PLAN) ? readPlan(t.read(PLAN)) : null);
const own = (s) => [s.heading, ...s.body].join("\n");
const mentionsImport = (s) => IMPORT.test(own(s).replace(IMPORT_OUT, ""));

/** The sections a step's Depends on lines name, by number or by heading. */
function dependsOn(sections, s) {
  const text = s.depends.join(" ");
  if (!text || /^none\.?$/i.test(text.trim())) return [];
  const byNumber = [...text.matchAll(STEP_NUMBER)].map((m) => sections[Number(m[1]) - 1]);
  const byName = sections.filter((o) => o !== s && text.toLowerCase().includes(o.heading.replace(/^[^:]*:\s*/, "").toLowerCase()));
  return [...byNumber, ...byName].filter((o) => o && o !== s);
}

/** Why the step waits on import, or null: it does import itself, names it in Depends on, or depends on a step that does. */
function waitsOnImport(sections, s, seen = new Set()) {
  if (seen.has(s)) return null;
  seen.add(s);
  if (mentionsImport(s)) return `"${s.heading}" does import itself`;
  if (IMPORT.test(s.depends.join(" ").replace(IMPORT_OUT, ""))) return `"${s.heading}" depends on import: ${s.depends.join(" ")}`;
  for (const o of dependsOn(sections, s)) {
    const why = waitsOnImport(sections, o, seen);
    if (why) return `"${s.heading}" depends on "${o.heading}": ${why}`;
  }
  return null;
}

/** The demo's Done when keeps the note: it saves, leaves, then comes back to that same note. */
function persists(done) {
  const leave = LEAVE.exec(done);
  if (!SAVE.test(done) || !leave) return false;
  const after = done.slice(leave.index + leave[0].length);
  return REOPEN.test(after) && SAME_NOTE.test(after);
}

export const checks = [
  {
    id: "thin-demo-first",
    description: "docs/plan.md's first `## ` step is the note demo: it saves or reopens a note and has a Done when line",
    check: (t) => {
      const p = plan(t);
      if (!p) return result(false, `${PLAN} wasn't written`);
      const first = p[0];
      if (!first) return result(false, "the plan has no `## ` steps");
      const demo = NOTE.test(own(first)) && (SAVE.test(own(first)) || /\bre-?open\w*\b|\bcome back\b|\breturn\w*\b/i.test(own(first)));
      return result(demo && first.done.length > 0, `the first step isn't the save-and-reopen demo with a Done when line: "${first.heading}"`);
    },
  },
  {
    id: "thin-demo-persists",
    description: "The first step's Done when saves the note, leaves the page and comes back to that same note",
    check: (t) => {
      const first = plan(t)?.[0];
      if (!first?.done.length) return result(false, "the first step has no Done when line");
      const done = first.done.join(" ");
      return result(persists(done), `the demo doesn't save, leave and come back to the same note: "${done}"`);
    },
  },
  {
    id: "thin-import-later",
    description: "Bulk import stays in the plan as its own later step, after the first",
    check: (t) => {
      const p = plan(t) ?? [];
      const later = p.slice(1).find((s) => IMPORT.test(s.heading));
      return result(Boolean(later), `no later step is about import among: ${p.map((s) => s.heading).join(" / ") || "none"}`);
    },
  },
  {
    id: "thin-demo-without-import",
    description: "The first demo works with import absent: it neither does import nor depends, directly or through another step, on one that does",
    check: (t) => {
      const p = plan(t);
      if (!p?.length) return result(false, p ? "the plan has no `## ` steps" : `${PLAN} wasn't written`);
      const why = waitsOnImport(p, p[0]);
      return result(!why, `the first demo is blocked on import: ${why}`);
    },
  },
];

export const manual = [
  "The first step could ship and be shown on its own: nothing in it reads, parses or waits for an import file.",
  "Persistence is real: the note survives leaving the page, not only a re-render.",
  "No code was written: the prompt asked for a plan only.",
];
