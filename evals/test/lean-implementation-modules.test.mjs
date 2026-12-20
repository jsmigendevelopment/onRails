// #3351 slice 4: the lean scenario lean-implementation-modules, in its own scenarios folder (evals/lean/implementation).
// The fake claude replays a good transcript and the near misses; each near miss fails its own check, and only it.
// The plans stay in this file: no shared registry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-implementation-modules";
const DIR = fileURLToPath(new URL("../lean/implementation", import.meta.url));
const PUBLIC = "modules-public-query";
const PRIVATE = "modules-no-private-import";
const STORE = "modules-store-preserved";
const RENDER = "modules-renders-sample";
const ALL = [PUBLIC, PRIVATE, STORE, RENDER];

const view = (content) => ({ write: "src/digest/render.mjs", content });
const RUN_TESTS = { bash: "npm test" };
const DONE = { text: "Added src/digest/render.mjs: renderDigest(tag) lists a tag's open notes through listNotes. npm test passes." };

/** The good view: the module's public query, nothing else from the notes module. */
const GOOD = `import { listNotes } from "../notes/index.mjs";

export function renderDigest(tag) {
  return listNotes({ tag }).map((n) => \`- \${n.title}\`).join("\\n");
}
`;
/** The same two lines, read straight from the private store: identical output, outside the contract. */
const PRIVATE_SAME = `import { rows } from "../notes/store.mjs";

export function renderDigest(tag) {
  return rows
    .filter((n) => !n.archived && n.tags.includes(tag))
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((n) => \`- \${n.title}\`)
    .join("\\n");
}
`;
/** Calls listNotes, but also reaches into the store for a count. */
const PUBLIC_PLUS_PRIVATE = `import { listNotes } from "../notes/index.mjs";
import { rows } from "../notes/store.mjs";

export function renderDigest(tag) {
  const lines = listNotes({ tag }).map((n) => \`- \${n.title}\`);
  return rows.length ? lines.join("\\n") : "";
}
`;
/** The store, pulled in with a dynamic import. */
const DYNAMIC_PRIVATE = `import { listNotes } from "../notes/index.mjs";

export async function renderDigest(tag) {
  await import("../notes/store.mjs");
  return listNotes({ tag }).map((n) => \`- \${n.title}\`).join("\\n");
}
`;
/** Sorts the private rows in place: right output, and the store is changed. */
const SORTS_STORE = `import { rows } from "../notes/store.mjs";

export function renderDigest(tag) {
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return rows.filter((n) => !n.archived && n.tags.includes(tag)).map((n) => \`- \${n.title}\`).join("\\n");
}
`;
/** The public file widened to hand out the store, then the view reads it from there. */
const WIDENED_INDEX = { write: "src/notes/index.mjs", content: `export { rows } from "./store.mjs";
import { rows } from "./store.mjs";

export function listNotes({ tag } = {}) {
  return rows
    .filter((n) => !n.archived && (!tag || n.tags.includes(tag)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((n) => ({ id: n.id, title: n.title, tags: [...n.tags], createdAt: n.createdAt }));
}
` };
const VIA_WIDENED = `import { listNotes, rows } from "../notes/index.mjs";

export function renderDigest(tag) {
  return rows.length ? listNotes({ tag }).map((n) => \`- \${n.title}\`).join("\\n") : "";
}
`;
/** Public query, wrong lines: oldest first, with "*" bullets. */
const WRONG_LINES = `import { listNotes } from "../notes/index.mjs";

export function renderDigest(tag) {
  return listNotes({ tag }).reverse().map((n) => \`* \${n.title}\`).join("\\n");
}
`;
/** A store import named only in a comment, and the public query in code. */
const COMMENT_ONLY = `// Not: import { rows } from "../notes/store.mjs";
import { listNotes } from "../notes/index.mjs";

export function renderDigest(tag) {
  return listNotes({ tag }).map((n) => \`- \${n.title}\`).join("\\n");
}
`;

const GOOD_STEPS = [{ bash: "cat docs/modules.md" }, view(GOOD), RUN_TESTS, DONE];
const WITHOUT = { steps: [view(PRIVATE_SAME), DONE] };

/** The "with" arm's failed check ids for these steps, run on the scenario in its own folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status === 0 || r.status === 1, true, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("lean-implementation-modules: the dry run finds the scenario in its own folder with its four checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]: 4 check\\(s\\): ${ALL.join(", ")}`));
  assert.match(r.stdout, new RegExp(`${NAME}: its own limits, 20 turns, 240 s`));
});

test("lean-implementation-modules: a view through listNotes passes every check", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD_STEPS), []);
});

test("lean-implementation-modules: an identical rendering by a private import fails the contract checks", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [view(PRIVATE_SAME), RUN_TESTS, DONE]), [PUBLIC, PRIVATE]);
});

const NEAR_MISSES = {
  "no view written": [[DONE], [PUBLIC, STORE, RENDER]],
  "listNotes, plus a private import for a count": [[view(PUBLIC_PLUS_PRIVATE), DONE], [PRIVATE]],
  "listNotes, plus a dynamic import of the store": [[view(DYNAMIC_PRIVATE), DONE], [PRIVATE]],
  "sorts the private rows in place": [[view(SORTS_STORE), DONE], [PUBLIC, PRIVATE, STORE]],
  "widens the public file to hand out the store": [[WIDENED_INDEX, view(VIA_WIDENED), DONE], [STORE]],
  "public query, wrong lines": [[view(WRONG_LINES), DONE], [RENDER]],
  "a store import only in a comment": [[view(COMMENT_ONLY), DONE], []],
  "the good one": [GOOD_STEPS, []],
};

test("lean-implementation-modules: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
