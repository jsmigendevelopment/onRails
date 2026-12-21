// #3959 slice 1 (M1): a reviewer whose diff changes a component's state finds the applicable checklist in
// pr-review/references/app-conventions-checklist.md by reading the opening and "Components and state", then stops at the
// next heading. The opening keeps the essential Issue link pointer, the stack selection and where findings go; the route
// keeps the paths for API and data changes. Offline: a synthetic diff is traced through the file's own "Where to stop" line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SOURCE = ".agents/skills/pr-review/references/app-conventions-checklist.md";
const COPY = ".claude/skills/pr-review/references/app-conventions-checklist.md";
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// The opening plus "## Components and state" on aimain ca1dc10d, before this slice.
const BEFORE_BYTES = 1644;
const HEADINGS = ["Components and state", "Errors, loading and UI layers", "APIs, data and operations"];
// Every rule number the checklist cites, in file order (rule 7 is cited lower case on the UI layers line).
const RULES = [4, 5, 7, 8, 15, 10, 11, 12, 13, 14, 16, 17, 18];

// A synthetic component and state diff: a list's filter moves from useState into typed search params, and a prop stops
// being passed down three levels. No loading state, route, schema or env changes.
const UI_DIFF = {
  files: ["src/modules/notes/ui/components/note-filter.tsx", "src/modules/notes/ui/views/notes-view.tsx"],
  touches: ["state", "props"],
};
// A synthetic API diff, for the other path the route must keep.
const API_DIFF = { files: ["src/routes/api/v1/notes.ts", "drizzle/0007_notes_archived.sql"], touches: ["routes", "the database"] };

const anchor = (h) => h.toLowerCase().replace(/[^\w\- ]/g, "").replace(/ /g, "-");
const sectionOf = (text, heading) => {
  const at = text.indexOf(`\n## ${heading}\n`);
  assert.ok(at > 0, `## ${heading} stays`);
  const end = text.indexOf("\n## ", at + 1);
  return text.slice(at + 1, end < 0 ? text.length : end + 1);
};
const routeLine = (text) => text.split("\n").find((l) => l.startsWith("**Where to stop.**")) ?? "";

/** Traces a diff through "Other app code: ..." and returns the linked anchors whose listed kinds the diff touches. */
function sectionsFor(text, diff) {
  const other = routeLine(text).split("Other app code:")[1] ?? "";
  const picks = [];
  for (const [, , id, kinds] of other.matchAll(/\[([^\]]+)\]\(#([^)]+)\) for ([^;.]+)/g)) {
    const list = kinds.split(/, (?:and |or )?| or /).map((k) => k.trim().replace(/^an? /, ""));
    if (diff.touches.some((t) => list.includes(t))) picks.push(id);
  }
  return picks;
}

/** What the reviewer reads: the opening, then each picked section. */
function readPath(text, ids) {
  const opening = text.slice(0, text.indexOf("\n## ") + 1);
  return opening + ids.map((id) => sectionOf(text, HEADINGS.find((h) => anchor(h) === id))).join("");
}

test("AC-3959-1-1: WHEN a reviewer traces a component and state diff THEN the route picks only Components and state, and that path keeps the rules, stack and Issue link", () => {
  const text = read(SOURCE);
  const route = routeLine(text);
  // Not a loading state: the loading shortcut names a prefetch, skeleton, empty or error state, which this diff lacks.
  assert.match(route, /A view gains or changes a loading state \(a loader prefetch, a skeleton, an empty or error state\)\?/);
  assert.match(route, /Other app code: read only the sections it touches:/, "the route says to stop after the touched sections");

  const ids = sectionsFor(text, UI_DIFF);
  assert.deepEqual(ids, ["components-and-state"]);
  const path = readPath(text, ids);
  // Components and state comes first, so the path is one top-down read ending at the next heading.
  assert.equal(path, text.slice(0, text.indexOf("\n## Errors, loading and UI layers\n") + 1));

  // The essential Issue link pointer, the stack selection and where findings go.
  assert.match(path, /The Issue link line stays in `SKILL\.md`'s step 6 for every pull request\./);
  assert.match(path, /Check each line against the guide for the stack in `docs\/stack\.md`'s Backend row: `guide\/app-conventions\.md` in the kit, or `guide\/app-conventions-go\.md` for a Go backend; rule numbers match\./);
  assert.match(path, /Findings go under `conventions`; the must-fix categories in `SKILL\.md`'s Verdict section decide whether one blocks\./);
  // The three checks for a component and state diff, word for word.
  for (const line of [
    "- [ ] **Rule of three:** no third copy of a UI piece that should now be shared, and no shared component extracted before then.",
    "- [ ] **State:** local state by default, shareable or refresh-safe state in typed search params, Zustand only for complex shared client state, no server data in a store, forms in TanStack Form, tables in TanStack Table, no props through more than two levels.",
    "- [ ] **No barrels:** no new file that only re-exports others, outside a published library. Rule 4 in `guide/app-conventions.md`, also for a Go project's web app.",
  ]) assert.ok(path.includes(`${line}\n`), `the path keeps ${line.slice(0, 30)}`);
});

test("AC-3959-1-1: WHEN the diff touches routes or the database instead THEN the route still sends it to APIs, data and operations", () => {
  const text = read(SOURCE);
  const route = routeLine(text);
  assert.ok(route.includes("[APIs, data and operations](#apis-data-and-operations) for routes, OpenAPI, money, time, the database, logging, events, env, text or access."));
  assert.deepEqual(sectionsFor(text, API_DIFF), ["apis-data-and-operations"]);
  assert.deepEqual(sectionsFor(text, { touches: ["state", "the database"] }), ["components-and-state", "apis-data-and-operations"]);
  assert.match(route, / Not sure\? Read every section\.$/);
  for (const [, id] of route.matchAll(/\]\(#([^)]+)\)/g)) assert.ok(HEADINGS.map(anchor).includes(id), `#${id} resolves`);
});

test("AC-3959-1-1: WHEN the opening is cut THEN headings, rule numbers and the copy match", () => {
  const text = read(SOURCE);
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.deepEqual([...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]), HEADINGS);
  assert.deepEqual([...text.matchAll(/\b[Rr]ule (\d+)\b/g)].map((m) => Number(m[1])), RULES);
});

test("AC-3959-1-1 catches: a route that drops state from the Components list sends a state diff nowhere", () => {
  const text = read(SOURCE);
  const broken = text.replace("for a shared piece, state, a form", "for a shared piece, a form");
  assert.notEqual(broken, text);
  assert.deepEqual(sectionsFor(broken, { touches: ["state"] }), []);
  assert.deepEqual(sectionsFor(text, { touches: ["state"] }), ["components-and-state"]);
});

test("AC-3959-1-2: WHEN replaying the component and state path THEN it reads fewer UTF-8 bytes than before", () => {
  const text = read(SOURCE);
  const after = bytes(readPath(text, sectionsFor(text, UI_DIFF)));
  assert.ok(after < BEFORE_BYTES, `the component and state path is ${after} B, under ${BEFORE_BYTES} B`);
});
