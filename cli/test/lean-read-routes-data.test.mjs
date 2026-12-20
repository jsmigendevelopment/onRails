// Tests for #3039 slice 2: stack-tanstack-start/references/routes-data.md opens with a short "## URL state" section
// (search validation and typed params) and says to stop there when choosing how a list filter lives in the URL. The
// SSR, streaming, loading, splitting and query examples sit word for word under "## Server data". Reads both mirrors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIRRORS = [".agents/skills/stack-tanstack-start", ".claude/skills/stack-tanstack-start"];
const REFERENCE = "references/routes-data.md";
const read = (path) => readFileSync(join(ROOT, path), "utf8").replaceAll("\r\n", "\n");
// The whole file an agent read for this task before the split, in UTF-8 bytes, at f5881ead8b01 and on aimain f976c4cb.
const BYTES_BEFORE = 4557;
// What the URL state route must keep: search validation, the parser rules, reading and writing, and typed params.
const URL_STATE = [
  "Filters, order, tabs and page counts are search params.",
  "`validateSearch: parseNotesSearch` fills defaults and falls back on bad values, so a bad link opens instead of failing",
  "`stripSearchParams` keeps defaults out of the URL.",
  "typed with `SearchSchemaInput` so links may leave fields out.",
  "No schema library there: routes ship in the entry chunk",
  "The server still checks every input with the module's Zod schemas; a unit test keeps the two in step.",
  "Read with `useSearch({ from })`, write with `navigate({ search: (prev) => ... })` or `<Link search>`, and put what the loader needs in `loaderDeps`.",
  "A dynamic route parses its params with a plain function (`params.parse`, such as `parseNoteParams`).",
  "Unlike search, no fallback: return `false` for a shape that can't match",
  "`throw notFound()` from the loader, and give the route a designed `notFoundComponent`. Both answer 404.",
];
// The server data items, in order, each once: the full SSR and query examples the short route points to.
const SERVER_DATA = ["SSR mode per route.", "Streaming.", "Loading.", "Code splitting is automatic.", "Query keys and options", "Optimistic writes", "Background states."];
const SERVER_KEPT = [
  "Lint asks for the reason:",
  "// ssr: the canvas editor reads window and devicePixelRatio when it renders.",
  "`void queryClient.infiniteQuery(opts).catch(() => undefined)`",
  "`defaultPendingMs: 300` and `defaultPendingMinMs: 500`",
  "`pnpm check:budgets` (each page's `route JS`)",
  "Invalidate by prefix after a write.",
  "`showErrorToast(title, error, retry)`",
  "\"Couldn't refresh. Showing data from <time>\" and Retry",
];

/** The text under a `## ` heading, up to the next `## ` heading. */
function section(text, heading) {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `missing ## ${heading}`);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start + 1, end < 0 ? undefined : end + 1);
}

const items = (text) => text.split("\n").filter((line) => line.startsWith("- **")).map((line) => line.slice(4, line.indexOf("**", 4)));

test("AC-routesdata-1: WHEN selecting how to represent a list filter THEN the short route preserves search validation and typed params and points to the full SSR and query examples", () => {
  const texts = MIRRORS.map((m) => read(`${m}/${REFERENCE}`));
  assert.equal(texts[0], texts[1], "both mirrors hold the same reference");
  const ref = texts[0];

  // The intro still carries the load trigger, the rule pointer and every recipe link.
  const intro = ref.slice(0, ref.indexOf("\n## URL state\n"));
  assert.match(intro, /^# Routes, search params and server data\n/);
  assert.match(intro, /its Code rules and checks and Change it safely still apply\./);
  assert.match(intro, /Recipes: `tanstack\/README\.md`; `tanstack\/start\.md`, `tanstack\/router\.md` and `tanstack\/query\.md` when a rule here is unclear; note forms follow `tanstack\/form\.md`\./);

  // The URL state section comes first, says to stop and names what sends the reader on.
  const urlState = section(ref, "URL state");
  assert.ok(ref.indexOf("\n## URL state\n") < ref.indexOf("\n## Server data\n"), "URL state comes before server data");
  assert.match(urlState, /list filter, order, tab, page count or route id lives in the URL: read this section and stop\./);
  assert.match(urlState, /Read \[Server data\]\(#server-data\) only for SSR mode, streaming, loading, code splitting, query keys, optimistic writes or background states\./);
  assert.deepEqual(items(urlState), ["State in the URL.", "Typed params."], "URL state holds only search params and typed params");
  for (const phrase of URL_STATE) assert.ok(urlState.includes(phrase), `URL state keeps "${phrase}"`);

  // Every server data example survives, in order, once each, and none sits in the short route.
  const serverData = section(ref, "Server data");
  assert.deepEqual(items(serverData), SERVER_DATA, "server data keeps every item in order");
  assert.deepEqual(items(ref), ["State in the URL.", "Typed params.", ...SERVER_DATA], "no item added, dropped or repeated");
  for (const phrase of SERVER_KEPT) {
    assert.ok(serverData.includes(phrase), `server data keeps "${phrase}"`);
    assert.ok(!urlState.includes(phrase), `URL state does not repeat "${phrase}"`);
  }
  assert.match(serverData, /```tsx\n  export const Route = createFileRoute\('\/board'\)\(\{\n[\s\S]*?ssr: false,\n[\s\S]*?\}\)\n  ```/);

  // The read stops at server data: well under half the bytes of the whole file before.
  const readBytes = Buffer.byteLength(ref.slice(0, ref.indexOf("\n## Server data\n")), "utf8");
  assert.ok(readBytes * 2 < BYTES_BEFORE, `URL state read ${readBytes} B is under half of ${BYTES_BEFORE} B`);
});

test("AC-routesdata-1: the existing callers still reach the reference", () => {
  for (const mirror of MIRRORS) {
    const entry = read(`${mirror}/SKILL.md`);
    assert.match(entry, /\*\*Route, query or server data work\?\*\* Load `references\/routes-data\.md` first/, `${mirror}/SKILL.md still sends route work to it`);
    assert.match(entry, /^\| `references\/routes-data\.md` \| Route, query or server data work/m, `${mirror}/SKILL.md still indexes it`);
  }
});
