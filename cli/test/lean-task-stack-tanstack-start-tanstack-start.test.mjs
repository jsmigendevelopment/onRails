// #3065 slice 1: a builder or reviewer checks a change to a server function's input. routes-data.md and the recipe
// README send Start work to references/tanstack/start.md. The recipe now puts the prompt, the version and the server
// function rules first, with the validation test and the client build check, and leaves routes, SSR, streaming, the
// runtime, the prompt source and the API check below "Routes and rendering", where a server function review stops.
// These tests check that the shorter path keeps every step and destination, that nothing was dropped from the whole
// file, and that both installed mirrors carry the same text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const REF = "stack-tanstack-start/references/tanstack/start.md";
const MIRRORS = [".agents/skills", ".claude/skills"];
// The whole recipe on aimain before this slice (db271163; 3,308 B on 42d8d9313 too): the server function rules sat
// among the route rules, and both checks for them sat in the one Done when list at the end, so a review read it all.
const BYTES_BEFORE = 3308;
const STOP = "\n## Routes and rendering\n";

const read = (path) => readFileSync(join(REPO, path), "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

/** What a server function review reads: the recipe from the top up to "Routes and rendering". */
function serverFnPath(text) {
  const end = text.indexOf(STOP);
  assert.ok(end > 0, "routes follow the server function rules");
  return text.slice(0, end + 1);
}

const PROMPT = "> Build a TanStack Start application with file-based TanStack Router routes, validated search params, route loaders, typed server functions, full-document SSR, and streaming. Keep server-only work behind explicit boundaries, choose the appropriate SSR mode per route, and target the deployment runtime without changing the application model.";
const VERSION = "`@tanstack/react-start` **1.169.7** on npm, checked 2026-11-23 (MIT; peers React 18 or 19 and Vite 8). Its plugin bundles `@tanstack/start-plugin-core` 1.172.0. Pinned exactly in the pack.";

// What a server function input review must reach, word for word.
const SERVER_FN = {
  "routes the review and says where to stop": "Changing or reviewing a server function's input? Read through \"Server functions\" and stop before \"Routes and rendering\"",
  "sends input through one validator and controller": "**Server functions** go through the pass-through validator and one controller method (`respond()`), never `.validator(zodSchema)` directly (gotcha 4 in the stack skill), and return the `ApiResult` envelope.",
  "names the validation result": "Bad input comes back as `validation` with field messages.",
  "keeps server-only work on the server": "**Server-only boundaries:** bindings and secrets only inside `.server()`, `.handler()` or `createServerOnlyFn`; never name a server file `*.client.*`.",
  "tests the validation result": "- [ ] A controller test proves each server function's bad input returns `validation`.",
  "checks the client build": "- [ ] `pnpm build` passes with nothing from `cloudflare:workers` in `dist/client`.",
  "runs the full checks": "- [ ] `pnpm check`, `pnpm check:budgets`, `pnpm test:e2e` and `pnpm test:visual` pass.",
};

// What a server function review no longer reads, still in the whole file for route, rendering and API questions.
const BELOW = {
  "thin routes": "**Routes are thin:** validate params and search (`router.md`), prefetch with `queryClient.query()` or `queryClient.infiniteQuery()`, render a module view. No fetching in views.",
  "SSR mode": "A comment above `ssr:` says why (`local/ssr-needs-reason`). Give a non-SSR route a `pendingComponent`: the server renders it in its place.",
  "streaming": "**Streaming:** await what the page needs first; start the rest without awaiting and read it behind `<Suspense>` with a skeleton in the loaded shape (the \"More notes\" example).",
  "runtime": "**Runtime:** Cloudflare Workers through `@cloudflare/vite-plugin`; the environment is chosen at build time (`CLOUDFLARE_ENV`). Switching hosts is the Netlify section of the stack skill, not a rewrite.",
  "route head check": "- [ ] Every new route has `head()` with `pageHead()` (noindex for app pages) and appears in `ROUTES` in `e2e/helpers.ts`, so axe and the screenshots cover it.",
  "JavaScript off check": "- [ ] The page works with JavaScript off where it can, and its first part renders before the streamed part.",
  "prompt source": "Source: tanstack.com/start, \"Copy Start prompt\" (`TanStack/tanstack.com` `src/components/landing/StartLanding.tsx`, commit `bc3e24a`), read 2026-11-23.",
  "API check commit": "Read in `TanStack/router` at `ce46b21` (2026-11-19) and in the installed 1.169.7.",
  "API names": "`createServerFn` with `.validator()` and `.handler()`, `createServerOnlyFn`, `createMiddleware`, streaming through React Suspense, and the route `ssr` option (`true`, `'data-only'`, `false` or a function; `defaultSsr` in `createStart`).",
};

test("AC-1913141-1: WHEN reviewing a server function input change THEN the path identifies the validation result and the client build check with the original prompt and version", () => {
  const texts = MIRRORS.map((root) => read(`${root}/${REF}`));
  assert.equal(texts[1], texts[0], "both mirrors carry the same recipe");
  for (const [i, root] of MIRRORS.entries()) {
    const path = serverFnPath(texts[i]);
    assert.ok(path.includes(PROMPT), `${root}: the path keeps the official prompt`);
    assert.ok(path.includes(VERSION), `${root}: the path keeps the version`);
    assert.ok(path.includes("Load with an issue whose `Recipes:` line says `start`: a new route, server function or rendering change in a TanStack Start app. The pack (`stacks/tanstack-start/`) already follows it."), `${root}: the load condition is unchanged`);
    for (const [what, line] of Object.entries(SERVER_FN)) assert.ok(path.includes(line), `${root}: the path ${what}`);
    assert.ok(bytes(path) < BYTES_BEFORE, `${root}: the path reads ${bytes(path)} B, under the ${BYTES_BEFORE} B full read`);
  }
});

test("AC-1913141-1: WHEN the work is a route, rendering or an API question THEN the alternate route still reaches every rule, and the callers still route here", () => {
  for (const root of MIRRORS) {
    const text = read(`${root}/${REF}`);
    const path = serverFnPath(text);
    for (const [what, line] of Object.entries(BELOW)) {
      assert.ok(text.includes(line), `${root}: the whole recipe keeps the ${what}`);
      assert.ok(!path.includes(line), `${root}: the server function path skips the ${what}`);
    }
    assert.ok(text.includes("read on for routes, SSR, streaming, the runtime or the API check"), `${root}: the routing line names the alternate route`);
    assert.equal(text.match(/^- \[ \] /gm).length, 5, `${root}: all five done-when checks remain`);
    assert.equal(text.match(/^- \*\*/gm).length, 6, `${root}: all six kit rules remain`);
    assert.ok(read(`${root}/stack-tanstack-start/references/tanstack/README.md`).includes("| [`start.md`](start.md) | TanStack Start apps: routes, server functions, SSR | `@tanstack/react-start` 1.169.7 |"), `${root}: the README still routes Start work here`);
    assert.match(read(`${root}/stack-tanstack-start/references/routes-data.md`), /`tanstack\/start\.md`, `tanstack\/router\.md` and `tanstack\/query\.md` when a rule here is unclear/);
  }
});
