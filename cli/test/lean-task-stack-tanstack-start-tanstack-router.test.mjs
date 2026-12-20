// #3065 slice 2: a builder or reviewer checks a changed dynamic route. routes-data.md and the recipe README send
// route and params work to references/tanstack/router.md. The recipe now puts the prompt, the version and the
// dynamic-segment rule with its done-when check first, and leaves search params, links, pending states, code
// splitting, the prompt source and the API check below "Search, links and loading", where a dynamic-route review stops.
// These tests check that the shorter path keeps every step and destination, that nothing was dropped from the whole
// file, and that both installed mirrors carry the same text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const REF = "stack-tanstack-start/references/tanstack/router.md";
const MIRRORS = [".agents/skills", ".claude/skills"];
// The whole recipe on aimain before this slice (db271163; 3,557 B on 42d8d9313 too): the params rule sat in the
// middle of the kit's rules and its done-when line second of five at the end, so a dynamic-route review read it all.
const BYTES_BEFORE = 3557;
const STOP = "\n## Search, links and loading\n";

const read = (path) => readFileSync(join(REPO, path), "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

/** What a dynamic-route review reads: the recipe from the top up to "Search, links and loading". */
function segmentPath(text) {
  const end = text.indexOf(STOP);
  assert.ok(end > 0, "search, links and loading follow the dynamic-segment rules");
  return text.slice(0, end + 1);
}

const PROMPT = "> Build a TanStack Router application with a generated route tree, typed params and search schemas, route loaders, intent preloading, pending and error boundaries, and automatic code splitting. Keep shareable UI state in the URL and make every link and navigation call type-safe.";
const VERSION = "`@tanstack/react-router` **1.170.46** on npm, checked 2026-11-23 (MIT, React 18 or 19). Pinned exactly in the pack.";

// What a dynamic-route review must reach, word for word.
const SEGMENT = {
  "routes a dynamic-segment review and says where to stop": "Building or reviewing a dynamic segment? Read through \"Dynamic segments\" and stop before \"Search, links and loading\"",
  "parses params with the schema": "**Typed params:** parse with the schema and return `false` for a shape that can't match (the app's 404);",
  "throws notFound for a valid id that finds nothing": "`throw notFound()` from the loader when a valid id finds nothing;",
  "designs the not-found page": "a designed `notFoundComponent` (icon, title, a sentence, the way back).",
  "tests both not-found paths": "- [ ] Every dynamic segment has a params schema, and both not-found paths are tested (an e2e test for each).",
};

// What a dynamic-route review no longer reads, still in the whole file for other route work and API questions.
const BELOW = {
  "URL state rule": "**The URL holds shareable state:** filters, order, tabs, the selected item, page counts.",
  "plain validators": "write them as small plain functions in the module's `search.ts` (typed with `SearchSchemaInput`), not Zod;",
  "typed links": "Lint refuses a raw internal `<a href=\"/...\">`, a `to` built from a template or `+`, and `navigate('/path')`.",
  "pending defaults": "`defaultPendingComponent: PageSkeleton`, `defaultPendingMs: 300`, `defaultPendingMinMs: 500`;",
  "budgets": "prove a route's cost with `pnpm check:budgets` (`route JS` is the page's own chunks).",
  "search done-when": "- [ ] Every shareable piece of UI state is a validated search param, and a hand-edited bad value falls back instead of failing (an e2e test).",
  "lint done-when": "- [ ] No string-built paths: `pnpm lint` passes with no exceptions.",
  "skeleton done-when": "- [ ] A slow navigation shows the page skeleton, a fast one doesn't flash it.",
  "budget done-when": "- [ ] `pnpm check:budgets` passes; a budget raised says why in the pull request.",
  "prompt source": "Source: tanstack.com/router, \"Copy Router prompt\" (`TanStack/tanstack.com` `src/components/landing/RouterLanding.tsx`, commit `bc3e24a`), read 2026-11-23.",
  "API check commit": "Read in `TanStack/router` at `ce46b21` (2026-11-19) and in the installed packages.",
  "params parse API": "`params: { parse, stringify }` (returning `false` from `parse` means \"no match\")",
  "Start code-splitting note": "**One name that doesn't apply in Start:** `autoCodeSplitting` is a router-plugin option,",
  "split chunks": "The split is `component`, `errorComponent` and `notFoundComponent`, one chunk each; `loader`, `validateSearch` and `params` stay in the entry.",
};

test("AC-1913142-1: WHEN reviewing a dynamic segment THEN the path identifies the parameter schema and both not-found tests with the original prompt and version", () => {
  const texts = MIRRORS.map((root) => read(`${root}/${REF}`));
  assert.equal(texts[1], texts[0], "both mirrors carry the same recipe");
  for (const [i, root] of MIRRORS.entries()) {
    const path = segmentPath(texts[i]);
    assert.ok(path.includes(PROMPT), `${root}: the path keeps the official prompt`);
    assert.ok(path.includes(VERSION), `${root}: the path keeps the version`);
    assert.ok(path.includes("Load with an issue whose `Recipes:` line says `router`: routes, params, search params, links, loading and error boundaries."), `${root}: the load condition is unchanged`);
    for (const [what, line] of Object.entries(SEGMENT)) assert.ok(path.includes(line), `${root}: the path ${what}`);
    assert.ok(bytes(path) < BYTES_BEFORE, `${root}: the path reads ${bytes(path)} B, under the ${BYTES_BEFORE} B full read`);
  }
});

test("AC-1913142-1: WHEN the work is search params, links, loading or an API question THEN the alternate route still reaches every rule, and the callers still route here", () => {
  for (const root of MIRRORS) {
    const text = read(`${root}/${REF}`);
    const path = segmentPath(text);
    for (const [what, line] of Object.entries(BELOW)) {
      assert.ok(text.includes(line), `${root}: the whole recipe keeps the ${what}`);
      assert.ok(!path.includes(line), `${root}: the dynamic-segment path skips the ${what}`);
    }
    assert.ok(text.includes("read on for search params, links, pending states, code splitting or the API check"), `${root}: the routing line names the alternate route`);
    assert.equal(text.match(/^- \[ \] /gm).length, 5, `${root}: all five done-when checks remain`);
    assert.ok(read(`${root}/stack-tanstack-start/references/tanstack/README.md`).includes("| [`router.md`](router.md) | routes, params, search params, links | `@tanstack/react-router` 1.170.46 |"), `${root}: the README still routes params here`);
    assert.match(read(`${root}/stack-tanstack-start/references/routes-data.md`), /`tanstack\/router\.md` and `tanstack\/query\.md` when a rule here is unclear/);
    assert.match(read(`${root}/stack-tanstack-start/references/tanstack/start.md`), /validate params and search \(`router\.md`\)/);
  }
});
