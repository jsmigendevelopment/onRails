// Tests for #3956 slice 1: a builder placing a shareable filter finds the state rule by reading guide/app-conventions.md's
// intro, its "Find a rule" lookup and rule 2, and nothing else. The lookup tells a URL filter from a transient input and
// says which survives a reload; rule 2 keeps its precedence table and examples word for word. The path is smaller than
// it was on aimain before this slice, and both build-skill mirrors carry the same text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SOURCE = "guide/app-conventions.md";
const COPIES = [".agents/skills/build/references/app-conventions.md", ".claude/skills/build/references/app-conventions.md"];
const read = (path) => readFileSync(join(ROOT, path), "utf8");
// Intro, lookup and rule 2 on aimain ca1dc10d, before this slice: 3,324 B of directions and lookup plus 1,166 B of rule 2.
const BYTES_BEFORE = 4490;
const RULE_2 = "2. State lives in one right place";

const slug = (heading) => heading.toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-");
function section(text, heading) {
  const at = text.indexOf(`\n## ${heading}\n`);
  assert.ok(at > 0, `the page keeps ## ${heading}`);
  const end = text.indexOf("\n## ", at + 1);
  return text.slice(at + 1, end < 0 ? text.length : end + 1);
}
/** Everything the lookup tells the reader to read for rule 2: the paragraphs and table before rule 1, then rule 2. */
const readPath = (text) => text.slice(0, text.indexOf("\n## 1. ") + 1) + section(text, RULE_2);
/** The lookup row whose first column names `thing`, as { where, anchor }. */
function lookup(text, thing) {
  const rows = [...section(text, "Find a rule").matchAll(/^\| ([^|]+) \| ([^|]+) \| \[\d+\]\(#([^)]+)\) \|$/gm)];
  const row = rows.find(([, what]) => new RegExp(`\\b${thing}\\b`).test(what));
  assert.ok(row, `the lookup has a row for ${thing}`);
  return { where: row[2].trim(), anchor: row[3] };
}
/** The rule 2 table row whose first column names `thing`, as its "Lives in" cell. */
function livesIn(text, thing) {
  const row = section(text, RULE_2).split("\n").find((l) => l.startsWith("| ") && new RegExp(`\\b${thing}\\b`).test(l.split("|")[1]));
  assert.ok(row, `rule 2 has a row for ${thing}`);
  return row.split("|")[2].trim();
}

// The example: a list page with `?status=open` in its URL, and a search box whose half-typed text is a draft.
const EXAMPLE = [
  { state: "filter", lookupSays: /\*\*The URL\*\*, kept on refresh/, ruleSays: /^\*\*The URL,\*\* via the router's typed search params/ },
  { state: "draft", lookupSays: /\*\*Component state\*\*, lost on refresh/, ruleSays: /^\*\*Local\*\* \(`useState` or `useReducer`\)\. The default/ },
];
// Rule 2's precedence and examples, word for word, in this order.
const PRECEDENCE = [
  "Start local; move state only when it has a reason to leave.",
  "| Used by one component and its children: an open menu, a hover, a draft value | **Local** (`useState` or `useReducer`). The default |",
  "| Worth sharing or keeping on refresh: filters, sort, tabs, a search, the selected item, the page, a linkable dialog | **The URL,** via the router's typed search params (a Zod schema on the route) |",
  "| Complex client-only state shared by distant components | **Zustand,** and only then. Most apps need one or two stores, or none |",
  "| Data from the server | TanStack Query. Never copied into local state or a store. |",
  "| Form state | TanStack Form. |",
  "| A table's sorting, filtering, paging and columns | TanStack Table. Its sort, filter and page go in the URL. |",
  "No prop drilling past two levels: a value passing through more than two components that don't use it moves to the URL or a store.",
  "A filter outside the URL is lost on refresh.",
  "A store is the hardest to trace, so it comes last.",
];

test("AC-3956-s1-1: WHEN placing a URL filter and a transient input THEN the lookup sends both to rule 2, which keeps the precedence, the examples and which state survives a reload", () => {
  const text = read(SOURCE);
  for (const { state, lookupSays, ruleSays } of EXAMPLE) {
    const row = lookup(text, state);
    assert.equal(row.anchor, slug(RULE_2), `the ${state} row links rule 2`);
    assert.match(row.where, lookupSays, `the lookup places the ${state}`);
    assert.match(livesIn(text, state === "filter" ? "filters" : "draft"), ruleSays, `rule 2 places the ${state} the same way`);
  }
  const rule = section(text, RULE_2);
  let at = -1;
  for (const kept of PRECEDENCE) {
    const next = rule.indexOf(kept);
    assert.ok(next > at, `rule 2 keeps, in order: ${kept}`);
    at = next;
  }
  const path = readPath(text);
  assert.ok(path.includes("Looking up one convention? Read the paragraphs above and this table, then only the section the table names."));
  assert.ok(path.includes("[app-conventions-go.md](app-conventions-go.md)"), "the path still names the Go guide");
  assert.ok(path.includes("The examples name the default web stack"), "the path still names the stack the examples use");
});

test("AC-3956-s1-2: WHEN the filter lookup is replayed THEN it reads fewer UTF-8 bytes than before, and both mirrors match the source", () => {
  const text = read(SOURCE);
  const bytes = Buffer.byteLength(readPath(text), "utf8");
  assert.ok(bytes < BYTES_BEFORE, `the filter path is ${bytes} B, under the ${BYTES_BEFORE} B it was`);
  for (const copy of COPIES) assert.equal(read(copy), text, `${copy} is in sync with ${SOURCE}`);
});
