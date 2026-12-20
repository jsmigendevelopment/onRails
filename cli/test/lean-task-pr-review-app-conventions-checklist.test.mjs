import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3051 slice 4: pr-review/references/app-conventions-checklist.md opens with a route. A review whose app code is a
// view's changed loading state reads the opening and the "Errors, loading and UI layers" section, then stops; other app
// code reads the sections it touches. A shorter read must not lose the prefetch, skeleton, empty or error checks, and
// every one of the 17 checklist lines must stay reachable from the route.
const SOURCE = ".agents/skills/pr-review/references/app-conventions-checklist.md";
const COPY = ".claude/skills/pr-review/references/app-conventions-checklist.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain eada98c9), which every step 6 review read before the route.
const BEFORE_BYTES = 4434;
const LABELS = ["Rule of three", "State", "No barrels", "Errors", "Loading", "Error, empty and skeleton", "UI layers",
  "API versions", "OpenAPI", "Money", "Time", "Database", "Logging", "Events", "Env", "Translations", "Access"];

const text = read(SOURCE);
const bytes = (s) => Buffer.byteLength(s, "utf8");
// GitHub's heading anchor: lower case, punctuation dropped, spaces to hyphens.
const anchor = (h) => h.toLowerCase().replace(/[^\w\- ]/g, "").replace(/ /g, "-");
const sections = new Map(
  [...text.matchAll(/^## (.+)$/gm)].map((m, i, all) => [anchor(m[1]), text.slice(m.index, all[i + 1]?.index ?? text.length)]),
);
const opening = text.slice(0, text.indexOf("\n## ") + 1);
const route = opening.split("\n").find((l) => l.startsWith("**Where to stop.**")) ?? "";
const links = (s) => [...s.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]);
const clause = (start) => route.slice(route.indexOf(start)).split(/(?<=[.?]) /)[1] ?? "";
const loadingPath = links(clause("A view gains or changes a loading state"));
const otherPath = links(route.slice(route.indexOf("Other app code:")));
const checks = (s) => s.split("\n").filter((l) => l.startsWith("- [ ] **"));
const label = (l) => l.match(/^- \[ \] \*\*(.+?):\*\*/)[1];

test("AC-1913014-1: WHEN a view gains a loading state THEN the route reaches the prefetch, skeleton, empty and error checks", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.match(route, /^\*\*Where to stop\.\*\* A view gains or changes a loading state .+\? Read \[.+\]\(#.+\), then stop, unless the diff changes other app code too\./);
  assert.deepEqual(loadingPath, ["errors-loading-and-ui-layers"]);
  for (const id of links(route)) assert.ok(sections.has(id), `the route's #${id} is a heading in the file`);
  // The opening still says how to check each line and where findings go, so the short path keeps them.
  assert.match(opening, /`guide\/app-conventions\.md` in the kit, or `guide\/app-conventions-go\.md` for a Go backend; rule numbers match/);
  assert.match(opening, /Findings go under `conventions`; the must-fix categories in `SKILL\.md`'s Verdict section decide whether one blocks\./);
  const path = sections.get("errors-loading-and-ui-layers");
  assert.deepEqual(checks(path).map(label), ["Errors", "Loading", "Error, empty and skeleton", "UI layers"]);
  // Prefetch, no waterfall, and every dynamic area's three states.
  assert.match(path, /\*\*Loading:\*\* data prefetched in the route loader, no query waterfall, empty, loading and error states for every dynamic area\./);
  assert.match(path, /\*\*UI layers:\*\* the route prefetches, the view doesn't fetch, each section wraps `Suspense` around an error boundary, components are presentational\./);
  // Skeleton, empty and error states, and the must fix.
  assert.match(path, /error state: icon, title, the code's message, a next action, the reference ID;/);
  assert.match(path, /empty state: icon or illustration, a sentence, the primary action;/);
  assert.match(path, /skeleton matches the real layout with no shift; all on the design tokens\./);
  assert.match(path, /A bare "Error", a raw `error\.message` or a plain grey box is a must fix\./);
  // The error state's message and reference ID come from the Errors rule, which stays on the path for both stacks.
  assert.match(path, /\*\*Errors:\*\* the one typed error with a listed code, a specific message per expected error, a reference ID for the rest, nothing swallowed or re-thrown as generic\. Rule 5 in `guide\/app-conventions\.md` or `guide\/app-conventions-go\.md`\./);
});

test("AC-1913014-1: WHEN the route skips sections THEN every checklist line stays reachable", () => {
  // The alternate path: other app code reads the sections it touches, and an unsure reviewer reads them all.
  assert.deepEqual(otherPath, ["components-and-state", "apis-data-and-operations"]);
  assert.match(route, / Not sure\? Read every section\.$/);
  assert.deepEqual([...sections.keys()], ["components-and-state", "errors-loading-and-ui-layers", "apis-data-and-operations"]);
  const linked = new Set([...loadingPath, ...otherPath]);
  const reachable = [...sections].filter(([id]) => linked.has(id)).map(([, s]) => s).join("");
  // Every line the file had, once each, in the original order, under a section the route links.
  assert.deepEqual(checks(text).map(label), LABELS);
  assert.deepEqual(checks(reachable).map(label), LABELS);
  assert.deepEqual(checks(opening), [], "no checklist line hides in the opening");
});

test("AC-1913014-2 support: WHEN replaying the loading-state path THEN it reads fewer UTF-8 bytes than the whole file did", () => {
  const loadingRead = bytes(opening) + bytes(sections.get("errors-loading-and-ui-layers"));
  assert.ok(loadingRead < BEFORE_BYTES, `a loading-state review reads ${loadingRead} B, under ${BEFORE_BYTES} B`);
});
