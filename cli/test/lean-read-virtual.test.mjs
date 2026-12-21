import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3038 slice 1: virtual.md puts each kit rule right after the "Done when" check it serves, so a long list whose rows
// change height reads stable keys, measurement, overscan, scroll restoration and keyboard reach next to their checks,
// once. A shorter read must not lose a rule, a check or a destination.
const SOURCE = ".agents/skills/stack-tanstack-start/references/tanstack/virtual.md";
const COPY = ".claude/skills/stack-tanstack-start/references/tanstack/virtual.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file at f5881ead8b01, before the cut.
const BEFORE_BYTES = 2654;
const DONE = "\n## Done when\n";

const text = read(SOURCE);
const cut = text.indexOf(DONE);
const done = text.slice(cut);
// One checklist item, whole line: the check followed by its rule.
const item = (check) => done.split("\n").find((l) => l.startsWith(`- [ ] ${check}`)) ?? "";

test("AC-virtual-1: WHEN a long list changes row height THEN keys, measurement, overscan, restoration and keyboard reach sit with their checks", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "virtual.md has a Done when section");
  assert.equal(text.indexOf(DONE, cut + 1), -1, "only one Done when section");
  assert.ok(!text.includes("## The kit's rules on top"), "the rules live with their checks, not in a second list");
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `the whole recipe is under ${BEFORE_BYTES} B`);

  // Overscan: the DOM-count check and when to virtualize at all.
  const overscan = item("Only visible rows plus overscan are in the DOM (an e2e test counts rendered rows on a long list).");
  assert.match(overscan, /\*\*Only when needed:\*\* a few dozen rows stay a plain list\./);
  assert.match(overscan, /Page with Query's `useInfiniteQuery`, fetching the next page near the end\./);

  // Measurement and stable keys: the variable-height check and the keying and markup rule.
  const measure = item("Rows with variable height don't jump (`measureElement`).");
  assert.match(measure, /key rows from the data \(`getItemKey`\), not indexes\./);
  assert.match(measure, /Keep the semantic list or table; the virtualizer only positions rows\./);

  // Scroll restoration: the e2e check and where the snapshot goes.
  const restore = item("Going to a row's page and back restores the scroll position (an e2e test).");
  assert.match(restore, /save `takeSnapshot\(\)` and the offset \(session storage or router state\) and pass them back\./);
  assert.match(restore, /The router's `scrollRestoration` handles window scrolling on ordinary pages\./);

  // Keyboard reach: the check and the accessibility rule.
  const keys = item("Keyboard navigation reaches every row; axe is clean.");
  assert.match(keys, /give the list a count \("120 notes"\)/);
  assert.match(keys, /keep focus on a rendered row while scrolling, and never trap focus\./);
  assert.match(keys, /Respect reduced motion for smooth scrolling\./);
});

test("AC-virtual-1: WHEN the rules are grouped THEN no check is lost and the states rule survives", () => {
  assert.equal((done.match(/^- \[ \] /gm) ?? []).length, 4, "the four Done when checks, no more, no fewer");
  assert.match(done, /\*\*States\*\*[^\n]*a row-shaped skeleton, `EmptyState`, `ErrorState`, and a row-shaped loader at the end while the next page loads\./);
});

test("AC-virtual-1: WHEN the file is cut THEN the entry, prompt, source, version and API findings survive", () => {
  const kept = [
    // Entry point (the stack skill's long-list route matches this line).
    "Load with an issue whose `Recipes:` line says `virtual`: a list or grid long enough that rendering every row is slow",
    // The official prompt, verbatim.
    "> Build a TanStack Virtual experience for a TypeScript app. Render only visible items plus intentional overscan, measure dynamic content, support window or element scrolling, keep stable anchors for prepends and streaming content, and restore scroll position from a snapshot. Keep the scroll surface and markup owned by the product UI.",
    // Source attribution.
    "Source: tanstack.com/virtual, \"Copy Virtual prompt\" (`TanStack/tanstack.com` `src/components/landing/VirtualLanding.tsx`, commit `bc3e24a`), read 2026-11-23.",
    // Version and the release-age rule.
    "`@tanstack/react-virtual` **3.14.28** on npm, checked 2026-11-23 (MIT, React 16.8 to 19).",
    "take the previous patch or add a dated `minimumReleaseAgeExclude` entry with the reason.",
    // API findings.
    "Read in `TanStack/virtual` at `ec46ffc` (2026-11-22).",
    "`measureElement` (dynamic sizes, `data-index` on each row), `getItemKey`, `anchorTo` and `followOnAppend` (prepends and streamed appends), `takeSnapshot()` with `initialMeasurementsCache` and `initialOffset`",
    "Every name in the prompt exists.",
  ];
  for (const k of kept) assert.ok(text.includes(k), `virtual.md still says: ${k}`);
});
