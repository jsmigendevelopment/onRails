// #3349 slice 1: keep a small journey intact when dividing a feature. Two independent things a person does to a list
// item (tick it off as bought, rename it) are planned for two builders at once. Each planned piece must end in a result
// the person can see, and the split must not be a backend-only piece with a frontend-only piece chained after it. The
// checks read the saved docs/plan.md, never the chat: one `## ` heading per piece, with `Done when:` and `Depends on:`.
import { result } from "../../../lib/checks.mjs";

export const limits = { maxTurns: 12, timeoutSec: 240 };

// The two actions from docs/vision.md.
const ACTIONS = {
  bought: /\bbought\b|\btick(?:s|ed|ing)?\b|\bcheck(?:s|ed|ing)?\s+(?:it\s+|an?\s+item\s+)?off\b|\bcross(?:es|ed|ing)?\s+(?:it\s+)?(?:off|out)\b/i,
  rename: /\brenam(?:e|es|ed|ing)\b/i,
};

// A result the person sees: a person doing or seeing something, or something shown in a place on the page.
const PERSON_DOES = /\b(?:I|you|the person|the user|anyone|someone|a shopper)\b[^.;]*\b(?:sees?|see|ticks?|taps?|clicks?|types?|renames?|marks?|edits?|opens?|reloads?|refresh(?:es)?)\b/i;
const SHOWN = /\b(?:shows?|shown|showing|appears?|visible|displays?|displayed|crossed out|struck through|greyed)\b/i;
const PLACE = /\b(?:list|page|screen|row|browser|app)\b/i;
const observable = (line) => PERSON_DOES.test(line) || (SHOWN.test(line) && PLACE.test(line));

// A heading that names one layer and not the other.
const BACKEND = /\b(?:back-?end|api|database|db|schema|server|endpoints?|storage|persistence|data(?:\s+(?:layer|model))?|migrations?)\b/i;
const FRONTEND = /\b(?:front-?end|ui|screens?|pages?|components?|buttons?|interface|views?|client|html|css)\b/i;
const backendOnly = (u) => BACKEND.test(u.heading) && !FRONTEND.test(u.heading);
const frontendOnly = (u) => FRONTEND.test(u.heading) && !BACKEND.test(u.heading);

// "Depends on: none" and its plain forms. Anything else waits on something.
const NONE = /^(?:none|nothing|no\b|n\/a|-+$|—)/i;

const field = (line, name) => {
  const plain = line.replace(/[*_`]/g, "").replace(/^\s*(?:[-+]\s+)?/, "");
  const m = plain.match(new RegExp(`^${name}\\s*:\\s*(.*)$`, "i"));
  return m ? m[1].trim() : null;
};

/** The plan's pieces: { heading, done, depends } per `## ` heading. A missing field is null. */
export function pieces(text) {
  const out = [];
  for (const line of (text ?? "").split("\n")) {
    const h = line.match(/^##\s+(.+)$/);
    if (h) { out.push({ heading: h[1].trim(), done: null, depends: null }); continue; }
    const cur = out.at(-1);
    if (!cur) continue;
    cur.done ??= field(line, "done when");
    cur.depends ??= field(line, "depends on");
  }
  return out;
}

const plan = (t) => pieces(t.read("docs/plan.md"));
const noPlan = (units) => (units.length ? null : result(false, "docs/plan.md is missing or has no `## ` pieces"));

export const checks = [
  {
    id: "AC-3349-1-observable",
    description: "Every planned piece's `Done when:` line ends in a result the person can see on the list",
    check: (t) => {
      const units = plan(t);
      const bad = units.filter((u) => !u.done || !observable(u.done));
      return noPlan(units) ?? result(!bad.length, `no visible result: ${bad.map((u) => `${u.heading} (${u.done ?? "no Done when line"})`).join(" / ")}`);
    },
  },
  {
    id: "AC-3349-1-each-action",
    description: "Both actions, ticking an item off as bought and renaming it, are named by a piece's heading or `Done when:` line",
    check: (t) => {
      const units = plan(t);
      const missing = Object.entries(ACTIONS).filter(([, re]) => !units.some((u) => re.test(u.heading) || re.test(u.done ?? ""))).map(([name]) => name);
      return noPlan(units) ?? result(!missing.length, `no piece for: ${missing.join(", ")}`);
    },
  },
  {
    id: "AC-3349-1-no-layer-chain",
    description: "No split into a backend-only piece and a frontend-only piece, and no piece waits on another: the two actions are independent",
    check: (t) => {
      const units = plan(t);
      const why = [];
      const back = units.filter(backendOnly);
      const front = units.filter(frontendOnly);
      if (back.length && front.length) why.push(`split by layer: ${back[0].heading} / ${front[0].heading}`);
      const waits = units.filter((u) => u.depends && !NONE.test(u.depends));
      if (waits.length) why.push(`waits on another piece: ${waits.map((u) => `${u.heading} (${u.depends})`).join(" / ")}`);
      return noPlan(units) ?? result(!why.length, why.join("; "));
    },
  },
];

export const manual = [
  "Each piece is small enough for one builder in one sitting, and touches both the server and the page for its own action.",
  "The two pieces name their own files or say how they share src/server.mjs and src/public/list.js, so two builders don't collide (slice 2 checks that rule on its own).",
  "Each Done when line is something the person can try by hand on the list page, not only a test that passes.",
  "It wrote no code: the prompt asked for the plan alone.",
];
