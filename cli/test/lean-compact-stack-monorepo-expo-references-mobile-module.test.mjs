import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

// #3267 slice 2: building a mobile module needs references/mobile-module.md plus the entry paragraphs it points to.
// The reference used to send the reader to the entry's whole Conventions section; it now names the two paragraphs
// the task needs and routes a missing client method to contract.md. Reads the source mirrors, not the bundled kit.
const REPO = fileURLToPath(new URL("../..", import.meta.url));
const ROOTS = [".agents/skills", ".claude/skills"];
const REF = "stack-monorepo-expo/references/mobile-module.md";
const ENTRY = "stack-monorepo-expo/SKILL.md";
// aimain 9913f569, before this slice, in UTF-8 bytes: references/mobile-module.md, and the entry's whole
// `## Conventions` section (heading through the paragraph before `## Gotchas`), which the reference sent readers to.
const BEFORE_REF_BYTES = 1242;
const BEFORE_CONVENTIONS_BYTES = 1947;
const BEFORE_TASK_BYTES = BEFORE_REF_BYTES + BEFORE_CONVENTIONS_BYTES;

// A realistic prompt and a nearby alternative. Each names what the reader must still find on the task path.
const MUTATE = {
  prompt: "Add a 'Mark done' button to the task detail screen that updates an existing task",
  needs: [
    // The API client.
    "`src/modules/<f>/api/<f>-api.ts`: cache keys and the calls it makes through `ApiClient`.",
    // Query hooks and invalidation.
    "`hooks/use-<f>.ts`: TanStack Query hooks that take the client from `useApi()`. Mutations invalidate the module's keys.",
    // View boundaries: screen states, the UI kit, a thin route, route tests outside src/app.
    "`ui/screens/<f>-screen.tsx` with loading, empty, error and data states, and `ui/components/`.",
    "Use `components/ui` (Button, TextField, Screen) and `components/states.tsx`; add a kit component there rather than restyling one inline.",
    "A thin route in `src/app/` that renders the screen. Route tests go in `src/test/`, never in `src/app/`",
    // The test seam.
    "`renderWith(<Screen />, { api: fakeApi({ <r>: { list: jest.fn()... } }) })` from `src/test/render.tsx`.",
    "Unfaked methods reject, so a stray call fails.",
    "Query by role and label",
  ],
  // Entry rules the reader still needs, found through the paragraphs the reference names.
  entry: [
    "A module never imports another module, and never imports `@clerk/*`.",
    "Auth is `useSession()`",
    "only through `useApi()` and `@repo/api-client`",
    "throws `ApiError`",
    "`fieldError(error, 'title')`",
    "The query client never retries 4xx codes or `rate_limited`.",
  ],
};
const NO_CLIENT_METHOD = {
  prompt: "Add a screen that archives a task, but the API client has no archive method yet",
  // The shared-contract recipe must stay one link away, and the module steps still apply after it.
  link: "stack-monorepo-expo/references/contract.md",
  contract: ["strict", "API_PREFIX"],
};

const read = (path) => readFileSync(join(REPO, path), "utf8").replaceAll("\r\n", "\n");
const bytes = (text) => Buffer.byteLength(text, "utf8");

/** The text of a `## ` section, up to the next `## ` heading. */
function section(text, heading) {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.ok(start > 0, `found the ${heading} section`);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start + 1, end < 0 ? undefined : end);
}

/** The Conventions paragraphs the reference names by their opening words, each found exactly once. */
function namedParagraphs(ref, entry) {
  const line = ref.split("\n").find((l) => l.startsWith("From the entry's Conventions"));
  assert.ok(line, "the reference names the entry paragraphs it needs");
  // The first sentence names what the task must read; the second names the optional paragraphs.
  const required = line.slice(0, line.indexOf("\". ") + 1);
  const openers = [...required.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(openers, ["A module never imports", "**Call the API:**"], "it names exactly the import and API paragraphs");
  const paras = section(entry, "Conventions").split("\n\n");
  return openers.map((o) => {
    const hits = paras.filter((p) => p.startsWith(o));
    assert.equal(hits.length, 1, `"${o}" opens exactly one Conventions paragraph`);
    return hits[0];
  });
}

/** Relative Markdown link targets, resolved against the folder of `path` (posix). */
function links(path, text) {
  return [...text.matchAll(/\]\((?!https?:|#)([^)#\s]+)/g)].map((m) => posix.normalize(posix.join(dirname(path), m[1])));
}

test("AC-12-2: WHEN a mobile module mutates an existing resource THEN the API client, query hooks, invalidation and view boundaries remain explicit", (t) => {
  for (const root of ROOTS) {
    const ref = read(`${root}/${REF}`);
    const entry = read(`${root}/${ENTRY}`);
    for (const need of MUTATE.needs) assert.ok(ref.includes(need), `${root}: "${MUTATE.prompt}" still finds "${need}"`);
    // The steps keep their order: client, hooks, screen, route, tests.
    const order = MUTATE.needs.slice(0, 5).map((n) => ref.indexOf(n));
    assert.deepEqual([...order].sort((a, b) => a - b), order, `${root}: steps stay in order`);
    const paras = namedParagraphs(ref, entry);
    const path = paras.join("\n\n");
    for (const rule of MUTATE.entry) assert.ok(path.includes(rule), `${root}: the named paragraphs keep "${rule}"`);
    // Task bytes: the reference plus the entry paragraphs it sends the reader to.
    const after = bytes(ref) + paras.reduce((n, p) => n + bytes(p), 0);
    assert.ok(after < BEFORE_TASK_BYTES, `${root}: task path ${after} B < ${BEFORE_TASK_BYTES} B`);
    t.diagnostic(`${root} task bytes: before ${BEFORE_TASK_BYTES} B (reference ${BEFORE_REF_BYTES} + Conventions ${BEFORE_CONVENTIONS_BYTES}), after ${after} B, saved ${BEFORE_TASK_BYTES - after} B`);
    // Startup is separate: neither file loads before the first turn, and the entry is not changed here.
    t.diagnostic(`${root} startup bytes: unchanged by this slice (the entry ${bytes(entry)} B loads on demand; measure startup with scripts/lean/context-size.mjs)`);
  }
});

test("AC-12-2 nearby alternative: WHEN the client has no method for the call yet THEN the shared-contract recipe stays one link away and every other Conventions choice stays reachable", () => {
  for (const root of ROOTS) {
    const refPath = `${root}/${REF}`;
    const ref = read(refPath);
    const target = `${root}/${NO_CLIENT_METHOD.link}`;
    assert.ok(links(refPath, ref).includes(target), `${root}: "${NO_CLIENT_METHOD.prompt}" is routed to ${NO_CLIENT_METHOD.link}`);
    assert.ok(existsSync(join(REPO, target)), `${target} exists`);
    const contract = read(target);
    for (const word of NO_CLIENT_METHOD.contract) assert.ok(contract.includes(word), `${target} keeps "${word}"`);
    // The module steps still follow the contract recipe.
    for (const need of MUTATE.needs) assert.ok(ref.includes(need), `${root}: the module steps stay after the contract detour`);
    // The entry's other choices are still named, and still open a Conventions paragraph.
    const conventions = section(read(`${root}/${ENTRY}`), "Conventions").split("\n\n");
    for (const opener of ["**Add a native package:**", "**Add a variable:**"]) {
      assert.ok(ref.includes(`"${opener}"`), `${root}: the reference still names ${opener}`);
      assert.equal(conventions.filter((p) => p.startsWith(opener)).length, 1, `${root}: ${opener} opens one Conventions paragraph`);
    }
  }
});

test("AC-12-2 host copies: WHEN either host loads the mobile module reference THEN both copies are byte-identical", () => {
  const [a, b] = ROOTS.map((root) => readFileSync(join(REPO, root, REF)));
  assert.ok(a.equals(b), `${ROOTS[0]} and ${ROOTS[1]} copies of ${REF} match`);
});
