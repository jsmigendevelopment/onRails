// #3065 slice 3: a builder or reviewer checks a write the server may refuse. routes-data.md and the recipe README send
// query work to references/tanstack/query.md. The recipe now puts the prompt, the version and the write rules first,
// and leaves reads, the five states, the prompt source and the API check below "Reads", where a write review stops.
// These tests check that the shorter path keeps every step and destination, that nothing was dropped from the whole
// file, and that both installed mirrors carry the same text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const REF = "stack-tanstack-start/references/tanstack/query.md";
const MIRRORS = [".agents/skills", ".claude/skills"];
// The whole recipe on aimain before this slice (5658870f; 3,127 B on 42d8d9313 too): the write rules sat between the
// API check and the five states, and both done-when lines for writes sat at the end, so a write review read it all.
const BYTES_BEFORE = 3127;
const STOP = "\n## Reads\n";

const read = (path) => readFileSync(join(REPO, path), "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

/** What a write review reads: the recipe from the top up to "Reads". */
function writePath(text) {
  const end = text.indexOf(STOP);
  assert.ok(end > 0, "reads follow the write rules");
  return text.slice(0, end + 1);
}

const PROMPT = "> Build a TanStack Query server-state layer for a TypeScript app. Use domain-shaped query keys, colocated query functions, optimistic mutations where useful, and targeted invalidation after writes. Include loading, error, empty, background-refetch, and stale-data states. Keep server data out of global client state.";
const VERSION = "`@tanstack/react-query` **5.108.3** on npm, checked 2026-11-23 (MIT, React 18 or 19). Published 2026-11-22, so the pack lists it in `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`. Pinned exactly.";

// What a refused-write review must reach, word for word.
const WRITE = {
  "routes a write review and says where to stop": "Building or reviewing a write? Read through \"Writes\" and stop before \"Reads\"",
  "names the key factory narrow invalidation needs": "a key factory (`all`, `lists()`, `details()`)",
  "places reads and writes": "**Hooks** in `use-<module>.ts`: reads and writes.",
  "limits optimistic writes": "**Optimistic only** for quick edits that almost always succeed (rename, delete, toggle). Never money, permissions, or anything another person sees at once.",
  "rolls back with the toast": "Snapshot every cached copy, change it, return the rollback; on error roll back and show `showErrorToast` (icon, title, the safe message, a reference id logged with the code, Try again and Dismiss).",
  "invalidates narrowly": "- [ ] Each write, when it settles, invalidates the narrowest key prefix that is still correct.",
  "tests the rollback unit and end to end": "- [ ] An optimistic write has a unit test for the change and the rollback, and an e2e test that the refused write rolls back with the toast.",
};

// What a write review no longer reads, still in the whole file for reads and API questions.
const BELOW = {
  "five states": "**The five states:** loading is a skeleton in the loaded shape;",
  "stale data banner": "a failed refetch with data keeps the data under a \"Couldn't refresh. Showing data from <time>\" banner with Retry.",
  "query client per request": "Create the `QueryClient` inside `getRouter()` (one per request on the server).",
  "one options function": "- [ ] Each read has one options function; components and loaders use it, never an inline key.",
  "state tests": "- [ ] The five states each have a test (unit for the presentational parts, e2e for the flow).",
  "no server data in client state": "- [ ] No server data in a store, a context or `useState` copies. Lint refuses Query, module hooks, server code and wire types in a Zustand store.",
  "prompt source": "tanstack.com/query, \"Copy Query prompt\" (`TanStack/tanstack.com` `src/components/landing/QueryLanding.tsx`, commit `bc3e24a`), read 2026-11-23.",
  "API check commit": "Read in `TanStack/query` at `b09d8e9` (2026-11-22).",
  "rollback context argument": "`useMutation` with `onMutate` / `onError` / `onSettled` (the value `onMutate` returns is the third argument of `onError`), `cancelQueries`, `getQueriesData`, `setQueriesData`, `invalidateQueries`",
  "deprecations": "`queryClient.query()` and `queryClient.infiniteQuery()` (with `pages`) replace `fetchQuery`, `prefetchQuery`, `ensureQueryData` and their infinite forms, which are deprecated in 5.108.",
};

test("AC-1913143-1: WHEN reviewing a write that may be refused THEN the path keeps narrow invalidation, rollback and end-to-end checks with the original prompt and version", () => {
  const texts = MIRRORS.map((root) => read(`${root}/${REF}`));
  assert.equal(texts[1], texts[0], "both mirrors carry the same recipe");
  for (const [i, root] of MIRRORS.entries()) {
    const path = writePath(texts[i]);
    assert.ok(path.includes(PROMPT), `${root}: the path keeps the official prompt`);
    assert.ok(path.includes(VERSION), `${root}: the path keeps the version`);
    assert.ok(path.includes("Load when an issue's `Recipes:` line says `query`: reading or writing server data."), `${root}: the load condition is unchanged`);
    for (const [what, line] of Object.entries(WRITE)) assert.ok(path.includes(line), `${root}: the path ${what}`);
    assert.ok(bytes(path) < BYTES_BEFORE, `${root}: the path reads ${bytes(path)} B, under the ${BYTES_BEFORE} B full read`);
  }
});

test("AC-1913143-1: WHEN the work is a read or an API question THEN the alternate route still reaches every rule, and the callers still route here", () => {
  for (const root of MIRRORS) {
    const text = read(`${root}/${REF}`);
    const path = writePath(text);
    for (const [what, line] of Object.entries(BELOW)) {
      assert.ok(text.includes(line), `${root}: the whole recipe keeps the ${what}`);
      assert.ok(!path.includes(line), `${root}: the write path skips the ${what}`);
    }
    assert.ok(text.includes("read on for reads, the five states or the API check"), `${root}: the routing line names the alternate route`);
    assert.equal(text.match(/^- \[ \] /gm).length, 5, `${root}: all five done-when checks remain`);
    assert.ok(read(`${root}/stack-tanstack-start/references/tanstack/README.md`).includes("| [`query.md`](query.md) | server data | `@tanstack/react-query` 5.108.3 |"), `${root}: the README still routes server data here`);
    assert.match(read(`${root}/stack-tanstack-start/references/routes-data.md`), /`tanstack\/query\.md` when a rule here is unclear/);
  }
});
