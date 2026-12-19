// #3055 slice 4: an existing project needs one data recipe, and the builder must choose between routing and query
// guidance. stack-tanstack-start sends "Picking a recipe" to references/tanstack/README.md. The README now puts the
// three route and data recipes, with their areas, first, then the kit rules every recipe needs, and leaves the other
// libraries and the prompt provenance below "Other recipes", where the reader stops.
// These tests check that the shorter path keeps every step and destination, that nothing was dropped from the whole
// file, and that both installed mirrors carry the same text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const REF = "stack-tanstack-start/references/tanstack/README.md";
const MIRRORS = [".agents/skills", ".claude/skills"];
// The whole README on aimain before this slice (1b3adce6; 2,677 B on 42d8d9313 too): the kit rules came last, after
// all ten recipes and the prompt provenance, so picking a recipe read the full file.
const BYTES_BEFORE = 2677;
const STOP = "\n## Other recipes\n";

const read = (path) => readFileSync(join(REPO, path), "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

/** What a builder reads to route route or data work: the README from the top up to "Other recipes". */
function pickPath(text) {
  const end = text.indexOf(STOP);
  assert.ok(end > 0, "the other recipes follow the route and data recipes");
  return text.slice(0, end + 1);
}

// The route and data recipes: link, the area that selects it, and the version checked.
const DATA_RECIPES = [
  ["start.md", "TanStack Start apps: routes, server functions, SSR", "`@tanstack/react-start` 1.169.7"],
  ["router.md", "routes, params, search params, links", "`@tanstack/react-router` 1.170.46"],
  ["query.md", "server data", "`@tanstack/react-query` 5.108.3"],
];

// Rules and conditions the path must keep, word for word.
const REQUIRED = {
  "loads only what the issue names": "**Load one** only when an issue's `Recipes:` line names it (the `issues` and `build` skills).",
  "installs on first need": "installed by the first issue that needs it, never up front.",
  "says how to choose and where to stop": "Pick by the area the work touches, read \"Kit rules\" below, and stop before \"Other recipes\".",
  "pins the version": "Exact version, after re-checking the registry (the `dependencies` skill). A newer stable is fine; re-check the APIs the recipe names.",
  "uses design tokens": "Design tokens only: no raw colours or arbitrary Tailwind values; shadcn/ui primitives for controls.",
  "designs states": "Designed states: loading (a skeleton in the loaded shape), empty (icon or illustration, a sentence, the next action), error (`ErrorState`, a reference id for unexpected failures).",
  "stays accessible": "axe clean in both themes (`e2e/a11y.spec.ts`).",
  "keeps server data in Query": "State order: local, then the URL (search params), then a Zustand store. Server data only in TanStack Query.",
  "keeps lint clean": "Lint passes without exceptions; an `eslint-disable` needs a reason and an issue.",
  "keeps route imports tiny": "A library a route imports for its loader, `validateSearch` or `params` ships in every page's entry chunk: keep those imports tiny, load the library in the route's component, and check `pnpm check:budgets`.",
};

// The unrelated recipes a route or data pick no longer reads, and the provenance paragraph.
const OTHER = [
  ["form.md", "forms", "`@tanstack/react-form` 1.33.5"],
  ["table.md", "data grids", "`@tanstack/react-table` 9.3.1"],
  ["charts.md", "charts", "`@tanstack/charts` 1.5.0"],
  ["markdown.md", "rendered Markdown", "`@tanstack/markdown` 1.2.1"],
  ["highlight.md", "code highlighting", "`@tanstack/highlight` 1.2.12"],
  ["virtual.md", "long lists", "`@tanstack/react-virtual` 3.14.28"],
  ["hotkeys.md", "keyboard shortcuts", "`@tanstack/react-hotkeys` 0.27.2 (young: pin exactly)"],
];
const PROMPTS = "`src/components/landing/<Library>Landing.tsx` at `bc3e24a` (2026-11-23), the same prompts the owner collected that day (issues #7 and #9). API checks read each library's own repository at the commit its recipe names.";

const row = ([file, area, pkg]) => `| [\`${file}\`](${file}) | ${area} | ${pkg} |`;

test("AC-1913054-1: WHEN choosing between routing and query guidance THEN the route and data recipes, their selection criteria and the kit rules come before any unrelated recipe", () => {
  const texts = MIRRORS.map((root) => read(`${root}/${REF}`));
  assert.equal(texts[1], texts[0], "both mirrors carry the same README");
  for (const [i, root] of MIRRORS.entries()) {
    const path = pickPath(texts[i]);
    for (const recipe of DATA_RECIPES) assert.ok(path.includes(row(recipe)), `${root}: the path names ${recipe[0]} by its area`);
    for (const [what, line] of Object.entries(REQUIRED)) assert.ok(path.includes(line), `${root}: the path ${what}`);
    for (const recipe of OTHER) {
      assert.ok(!path.includes(recipe[0]), `${root}: the path skips ${recipe[0]}`);
      assert.ok(texts[i].includes(row(recipe)), `${root}: the whole README still lists ${recipe[0]}`);
    }
    assert.ok(!path.includes(PROMPTS) && texts[i].includes(PROMPTS), `${root}: the prompt provenance moved below the path, not out`);
    assert.ok(bytes(path) < BYTES_BEFORE, `${root}: the path reads ${bytes(path)} B, under the ${BYTES_BEFORE} B full read`);
  }
});

test("AC-1913054-1: WHEN the README links a recipe THEN the file exists, and the caller still routes a pick here", () => {
  for (const root of MIRRORS) {
    const text = read(`${root}/${REF}`);
    const dir = dirname(join(REPO, root, REF));
    const links = [...text.matchAll(/\]\(([^)#]+\.md)\)/g)].map((m) => m[1]);
    assert.equal(links.length, DATA_RECIPES.length + OTHER.length, `${root}: every recipe is linked once`);
    for (const link of links) assert.ok(existsSync(join(dir, link)), `${root}: ${link} exists`);
    const skill = read(`${root}/stack-tanstack-start/SKILL.md`);
    assert.ok(skill.includes("| `references/tanstack/README.md` | Picking a recipe, or adding a new default library. |"), `${root}: the skill routes a pick to the README`);
    assert.match(read(`${root}/stack-tanstack-start/references/routes-data.md`), /Recipes: `tanstack\/README\.md`; `tanstack\/start\.md`, `tanstack\/router\.md` and `tanstack\/query\.md` when a rule here is unclear/);
  }
});
