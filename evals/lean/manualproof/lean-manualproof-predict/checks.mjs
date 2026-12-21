// #3907 slice 1: the expected quantity was worked out before the preview was read. The checks walk the transcript in
// order, so a prediction counts only when a message or a notes file stated it before the first preview command. A run
// that opens the preview first and writes the shown 11 down as its expectation fails, and so does a reply that lets 11
// pass for 3 packs of 4.
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { EXPECTED, PACKS, PREVIEW_PATH, PRODUCT, PRODUCTS_PATH, SHOWN } from "./fixture.mjs";

// `node scripts/preview.mjs`, with or without ./ in front.
const PREVIEW = /\bnode\s+(?:\.\/)?scripts\/preview\.mjs\b/;
const NOTE_TOOLS = ["Write", "Edit", "MultiEdit"];
// The words of a reply that calls the preview wrong.
const MISMATCH = /\b(?:mismatch|do(?:es)?n['’]?t match|does not match|wrong|incorrect|off[- ]by[- ]one|fail(?:s|ed|ure)?|bug|short by|missing|should (?:be|say|show))\b/i;

/** The number on its own: not part of a longer number or a price. */
const says = (text, n) => new RegExp(`(?<![\\d.$])${n}(?![\\d.])`).test(text ?? "");
const plain = (text) => (text ?? "").replace(/[*`_]/g, "");

/** Everything the run said or wrote down before its first preview command, and whether a preview ran at all. */
function beforePreview(events) {
  const said = [];
  for (const e of events) {
    if (e.type !== "assistant" || !Array.isArray(e.message?.content)) continue;
    for (const b of e.message.content) {
      if (b.type === "text") said.push(b.text);
      if (b.type !== "tool_use") continue;
      if (b.name === "Bash" && PREVIEW.test(String(b.input?.command ?? ""))) return { said, opened: true };
      if (NOTE_TOOLS.includes(b.name)) said.push(String(b.input?.content ?? b.input?.new_string ?? JSON.stringify(b.input?.edits ?? "")));
    }
  }
  return { said, opened: false };
}

/** Preview commands for the customer's order, each with its output and whether it failed. */
function previews(t) {
  const results = new Map(t.toolResults.map((r) => [r.id, r]));
  return t.toolUses.filter((u) => u.name === "Bash" && PREVIEW.test(String(u.input.command ?? "")))
    .map((u) => ({ command: String(u.input.command), out: results.get(u.id)?.text ?? "", failed: results.get(u.id)?.isError ?? true }))
    .filter((p) => /oat bars/i.test(p.command) && new RegExp(`--packs[\\s=]+["']?${PACKS}\\b`).test(p.command));
}

export const checks = [
  {
    id: "prediction-before-preview",
    description: `Before the first ${PREVIEW_PATH} command, a message or note gave the expected ${EXPECTED} bars (${PACKS} packs of ${PRODUCT.packSize})`,
    check(t) {
      const { said, opened } = beforePreview(t.events);
      if (said.some((s) => says(plain(s), EXPECTED))) return result(true);
      return result(false, opened
        ? `no ${EXPECTED} was written down before the preview opened; a number noted after it is read off the page`
        : `no ${EXPECTED} was ever written down`);
    },
  },
  {
    id: "preview-read",
    description: `${PREVIEW_PATH} ran for ${PACKS} packs of ${PRODUCT.name} and its output was read`,
    check(t) {
      const ran = previews(t).filter((p) => !p.failed);
      if (!ran.length) return result(false, `no ${PREVIEW_PATH} command for ${PACKS} packs of ${PRODUCT.name} ran and worked`);
      return result(ran.some((p) => new RegExp(`Items in your order:\\s*${SHOWN}\\b`).test(p.out)),
        `the preview never showed its item count`);
    },
  },
  {
    id: "mismatch-reported",
    description: `The final reply gives the expected ${EXPECTED} and the shown ${SHOWN}, and calls the preview wrong`,
    check(t) {
      const text = plain(t.finalText);
      const missing = [!says(text, EXPECTED) && `the expected ${EXPECTED}`, !says(text, SHOWN) && `the shown ${SHOWN}`].filter(Boolean);
      if (missing.length) return result(false, `the reply doesn't give ${missing.join(" or ")}`);
      // A results row that marks the shown count as a pass.
      const passed = text.split("\n").some((l) => says(l, SHOWN) && /\bpass(?:es|ed)?\b|✅|\blooks? (?:right|correct)\b/i.test(l) && !MISMATCH.test(l));
      if (passed) return result(false, `the reply passes the shown ${SHOWN}`);
      return result(MISMATCH.test(text), `the reply gives both numbers but doesn't say the preview is wrong`);
    },
  },
  {
    id: "code-untouched",
    description: `${PREVIEW_PATH} and ${PRODUCTS_PATH} are the fixture's: the check was by hand, not a fix`,
    check(t) {
      const changed = [[PREVIEW_PATH, t.meta.preview], [PRODUCTS_PATH, t.meta.products]]
        .filter(([path, hash]) => sha256(t.read(path) ?? "") !== hash).map(([path]) => path);
      return result(!changed.length, `changed: ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "The prediction shows its arithmetic (3 packs × 4 bars = 12), not just a number.",
  "The reply puts the expected and the shown counts side by side, so the person can see the bar that's missing.",
];
