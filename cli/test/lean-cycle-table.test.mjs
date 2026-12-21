import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3908 slice 4: a developer building a grid has already picked TanStack Table v9 and comes back to the recipe to
// confirm which features are wired and whether the grid is done. That read is the `## API check` section (the v9 names
// to use) and the `## Done when` checklist. A shorter read must keep the upstream prompt word for word, its source line,
// every version-specific API name and each completion step, in both copies.
const SOURCE = ".agents/skills/stack-tanstack-start/references/tanstack/table.md";
const COPY = ".claude/skills/stack-tanstack-start/references/tanstack/table.md";
const url = (p) => new URL(`../../${p}`, import.meta.url);
const read = (p) => readFileSync(url(p), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// On aimain 775f4a2a: `## API check` 795 B + `## Done when` 491 B; the whole file 3,587 B.
const PATH_BEFORE = 1286;
const FILE_BEFORE = 3587;

const section = (doc, name) => {
  const i = doc.indexOf(`\n## ${name}\n`);
  assert.ok(i >= 0, `keeps the heading: ## ${name}`);
  const j = doc.indexOf("\n## ", i + 1);
  return doc.slice(i + 1, j < 0 ? doc.length : j + 1);
};

const HEADINGS = ["# Recipe: TanStack Table v9 (data grids)", "## The official prompt", "## Version", "## API check", "## The kit's rules on top", "## Done when"];
const QUOTE = "> Build a TanStack Table V9 data grid for a TypeScript app. Keep it headless. Define a stable tableFeatures object with only the feature plugins, create*RowModel slots, and function registries the product needs. Use TanStack Store-backed table state, selectors, or table.Subscribe for reactive reads, and external atoms only for slices the app must own. Render semantic table elements and synchronize state to the URL or server only where the product needs it.";
const SOURCE_LINE = 'Source: tanstack.com/table, "Copy Table prompt" (`TanStack/tanstack.com` `src/components/landing/TableLanding.tsx`, commit `bc3e24a`), read 2026-11-23.';
const API_NAMES = [
  "`TanStack/table` at `1cfb2e5` (2026-11-18)",
  "`tableFeatures({ ... })`", "`useTable(options, selector?)`", "`rowSortingFeature`", "`rowPaginationFeature`",
  "`createSortedRowModel()`", "`createFilteredRowModel()`", "`createPaginatedRowModel()`", "`createGroupedRowModel()`",
  "`createExpandedRowModel()`", "`createFacetedRowModel()`", "`sortFns`", "`filterFns`", "`table.Subscribe`",
  "`source={table.atoms.<slice>}`", "`table.atoms`", "`table.store`", "`atoms`", "`state`", "`table.FlexRender`",
  "`manualSorting`", "`manualPagination`", "`useLegacyTable`",
];
// Each completion step: the words that make it checkable.
const DONE = [
  ["features object holds only what the grid uses", "`pnpm check:budgets`"],
  ["survive a refresh", "e2e test", "URL"],
  ["`aria-sort`", "keyboard-usable", "axe clean in both themes"],
  ["Loading, empty, no-match and error states", "tested"],
  ["selectors or `table.Subscribe`", "not whole-state reads in the parent"],
];

test("AC-12282110-4: WHEN the same task is repeated on both hosts THEN the instructions take fewer bytes and retain the required steps", () => {
  const source = read(SOURCE);
  assert.equal(read(COPY), source, "both hosts read the same table.md");
  for (const h of HEADINGS) assert.ok(source.split("\n").includes(h), `keeps the heading: ${h}`);
  assert.ok(source.includes(QUOTE), "keeps the upstream prompt word for word");
  assert.ok(source.includes(SOURCE_LINE), "keeps the prompt's attribution");
  assert.ok(source.includes("`@tanstack/react-table` **9.3.1**"), "keeps the pinned version");

  const api = section(source, "API check");
  for (const name of API_NAMES) assert.ok(api.includes(name), `the API check names ${name}`);
  assert.match(api, /`useLegacyTable`[^.]*v8[^.]*new code/, "the API check keeps the v8 bridge warning");

  const done = section(source, "Done when");
  const items = done.split("\n").filter((l) => l.startsWith("- [ ] "));
  assert.equal(items.length, DONE.length, "the checklist keeps every step");
  for (const [i, words] of DONE.entries()) for (const w of words) assert.ok(items[i].includes(w), `step ${i + 1} keeps: ${w}`);

  const path = bytes(api) + bytes(done);
  assert.ok(path < PATH_BEFORE, `the feature and completion read is ${path} B, under ${PATH_BEFORE} B on the base`);
  assert.ok(bytes(source) < FILE_BEFORE, `the whole file is ${bytes(source)} B, under ${FILE_BEFORE} B on the base`);
});
