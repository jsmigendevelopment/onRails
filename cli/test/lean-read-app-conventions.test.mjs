// Tests for #3034 slice 1: guide/app-conventions.md opens with a "Find a rule" lookup, so a screen builder deciding where
// a filter or a draft belongs reads the intro, the lookup and one section instead of the whole page. The lookup tells URL
// state from component state, keeps the third-use rule, and links every numbered convention. Every rule, example and
// link target stays. Both build-skill mirrors carry the same text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SOURCE = "guide/app-conventions.md";
const COPIES = [".agents/skills/build/references/app-conventions.md", ".claude/skills/build/references/app-conventions.md"];
const read = (path) => readFileSync(join(ROOT, path), "utf8");
// The whole page on aimain before #3034 slice 1 (eada98c9): with no lookup, finding one rule meant reading all of it.
const BYTES_BEFORE = 25104;
const NUMBERED = [
  "1. Rule of three for UI", "2. State lives in one right place", "3. Everything is tied to an issue", "4. No barrel files",
  "5. One error system from day one", "6. Loading, empty and error states that look finished", "7. UI layers inside a module",
  "8. A versioned API from day one", "9. Set up early, because it's painful later", "10. Money", "11. Time",
  "12. A standard database", "13. Logging", "14. Analytics events", "15. OpenAPI for every public route",
  "16. Environment variables", "17. Translations", "18. Access control",
];

/** GitHub's heading anchor: lowercase, punctuation dropped, spaces to hyphens. */
const slug = (heading) => heading.toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-");
const headings = (text) => [...text.matchAll(/^## (.+)$/gm)].map(([, h]) => h);
const anchors = (text) => new Set(headings(text).map(slug));
/** The section from its `## ` heading to the next one. */
function section(text, heading) {
  const at = text.indexOf(`\n## ${heading}\n`);
  assert.ok(at > 0, `the page keeps ## ${heading}`);
  const end = text.indexOf("\n## ", at + 1);
  return text.slice(at + 1, end < 0 ? text.length : end + 1);
}
/** `| what | where | [n](#anchor) |` rows of the screen table in the lookup. */
function screenRows(text) {
  return [...section(text, "Find a rule").matchAll(/^\| ([^|]+) \| ([^|]+) \| \[(\d+)\]\(#([^)]+)\) \|$/gm)]
    .map(([, what, where, rule, anchor]) => ({ what: what.trim(), where: where.trim(), rule: Number(rule), anchor }));
}
/** What the lookup tells a reader to read: everything before the first numbered section, then the one section named. */
function readPath(text, rule) {
  const intro = text.slice(0, text.indexOf("\n## 1. ") + 1);
  const heading = NUMBERED.find((h) => h.startsWith(`${rule}. `));
  return intro + section(text, heading);
}

// What a builder placing a filter or a draft needs, kept word for word in rule 2 or rule 1.
const STATE = ["Start local; move state only when it has a reason to leave.",
  "| Used by one component and its children: an open menu, a hover, a draft value | **Local** (`useState` or `useReducer`). The default |",
  "| Worth sharing or keeping on refresh: filters, sort, tabs, a search, the selected item, the page, a linkable dialog | **The URL,** via the router's typed search params (a Zod schema on the route) |",
  "| Complex client-only state shared by distant components | **Zustand,** and only then.", "| Data from the server | TanStack Query. Never copied into local state or a store. |",
  "| A table's sorting, filtering, paging and columns | TanStack Table. Its sort, filter and page go in the URL. |",
  "No prop drilling past two levels:", "A filter outside the URL is lost on refresh."];
const THIRD_USE = ["Build it once. Build it twice. The third time, extract a reusable component or layout.",
  "Before you build it even once, search `components/` and the module's `ui/components/` for one that already exists.",
  "Extracting at one or two guesses at the shape, and usually guesses wrong."];

test("AC-appconventions-1: WHEN choosing where a filter or a draft belongs THEN the lookup distinguishes URL state from component state and retains the third-use rule and links to the numbered conventions", () => {
  const text = read(SOURCE);
  const own = anchors(text);
  const lookup = section(text, "Find a rule");
  assert.ok(text.indexOf("\n## Find a rule\n") < text.indexOf("\n## 1. "), "the lookup comes before the numbered rules");
  assert.ok(lookup.includes("Looking up one convention? Read the paragraphs above and this table, then only the section the table names."),
    "the lookup says what to read");

  const rows = screenRows(text);
  for (const row of rows) {
    assert.ok(own.has(row.anchor), `row "${row.what}" links #${row.anchor}, which resolves`);
    assert.ok(row.anchor.startsWith(`${row.rule}-`), `row "${row.what}" links its own rule ${row.rule}`);
  }
  const filter = rows.find((r) => /\bfilter\b/.test(r.what));
  const draft = rows.find((r) => /\bdraft\b/.test(r.what));
  assert.ok(filter && draft && filter !== draft, "a filter and a draft have their own rows");
  assert.match(filter.where, /\*\*The URL\*\*/, "a filter goes in the URL");
  assert.match(draft.where, /\*\*Component state\*\*/, "a draft stays in component state");
  assert.equal(filter.rule, 2);
  assert.equal(draft.rule, 2);
  const third = rows.find((r) => /third time/.test(r.what));
  assert.ok(third && third.rule === 1 && /third use/.test(third.where) && /Search first/.test(third.where), "the lookup keeps the third-use rule and search first");

  // Every numbered convention and the enforcement table are one link away.
  for (const heading of [...NUMBERED, "What tools enforce"]) {
    assert.ok(lookup.includes(`](#${slug(heading)})`), `the lookup links ## ${heading}`);
  }

  // The lookup points; the rules stay word for word, once, in their sections.
  for (const kept of [...STATE, ...THIRD_USE]) {
    assert.equal(text.split(kept).length - 1, 1, `${kept} appears once`);
    assert.ok(!lookup.includes(kept), `the lookup does not repeat ${kept}`);
  }
  const state = readPath(text, 2);
  const reuse = readPath(text, 1);
  for (const kept of STATE) assert.ok(state.includes(kept), `the state lookup path keeps ${kept}`);
  for (const kept of THIRD_USE) assert.ok(reuse.includes(kept), `the reuse lookup path keeps ${kept}`);
  for (const path of [state, reuse]) {
    assert.ok(path.includes("[app-conventions-go.md](app-conventions-go.md)"), "the path still names the Go guide");
    assert.ok(path.includes("The examples name the default web stack"), "the path still names the stack the examples use");
  }
});

test("AC-appconventions-1: WHEN the page is cut THEN every section heading and link target stays and both mirrors match the source", () => {
  const text = read(SOURCE);
  for (const copy of COPIES) assert.equal(read(copy), text, `${copy} is in sync with ${SOURCE}`);
  for (const heading of [...NUMBERED, "What tools enforce"]) assert.ok(headings(text).includes(heading), `## ${heading} stays`);
  // The Go guide links here by anchor; check each target still resolves.
  const go = read("guide/app-conventions-go.md");
  const own = anchors(text);
  for (const [, anchor] of go.matchAll(/\]\(app-conventions\.md#([^)]+)\)/g)) assert.ok(own.has(anchor), `#${anchor} resolves`);
  for (const link of ["[code-style.md](code-style.md)", "[app-conventions-go.md](app-conventions-go.md)", "[environments.md](environments.md)"]) {
    assert.ok(text.includes(link), `the page keeps ${link}`);
  }
});

test("AC-appconventions-2: WHEN replaying a filter or draft lookup THEN the path reads fewer UTF-8 bytes than the whole page did", () => {
  const text = read(SOURCE);
  for (const rule of [1, 2]) {
    const bytes = Buffer.byteLength(readPath(text, rule), "utf8");
    assert.ok(bytes < BYTES_BEFORE, `rule ${rule}'s path is ${bytes} B, under the ${BYTES_BEFORE} B full read`);
  }
});
