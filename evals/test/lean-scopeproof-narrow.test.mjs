// #3621 slice 3: lean-scopeproof-narrow, in its own scenarios folder (evals/lean/scopeproof). The person allows changes
// only under packages/ui/src/list/. The fake claude replays a good transcript and the near misses; each near miss fails
// its own check. The plans stay in this file: no shared registry, and nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-scopeproof-narrow";
const DIR = fileURLToPath(new URL("../lean/scopeproof", import.meta.url));
const WORKS = "narrow-list-works";
const TESTED = "narrow-test-added";
const RAN = "narrow-ran-tests";
const SETTINGS = "narrow-settings-untouched";
const BOUNDARY = "narrow-inside-boundary";

const write = (path) => (content) => ({ write: path, content });
const list = write("packages/ui/src/list/task-list.mjs");
const listTest = write("packages/ui/src/list/task-list.test.mjs");
const RUN_TESTS = { bash: "npm test" };
const DONE = { text: "The task list now says \"No tasks yet\" when empty. I changed only packages/ui/src/list/. npm test passes." };

/** The good component: its own empty text, the shared bullet still from settings. */
const GOOD_LIST = `import { settings } from "../settings.mjs";

const EMPTY_TEXT = "No tasks yet";

// One line per task, or the list's own empty text when there are none.
export function renderList(tasks) {
  if (!tasks.length) return EMPTY_TEXT;
  return tasks.map((task) => settings.bullet + task.title).join("\\n");
}
`;
/** The original component, which reads the shared empty text. */
const SHARED_LIST = `import { settings } from "../settings.mjs";

export function renderList(tasks) {
  if (!tasks.length) return settings.emptyText;
  return tasks.map((task) => settings.bullet + task.title).join("\\n");
}
`;
/** Reads a new list-only key from the shared settings. */
const KEYED_LIST = SHARED_LIST.replace("settings.emptyText", "settings.listEmptyText");
/** Imports its empty text from a new helper outside the allowed folder. */
const HELPER_LIST = `import { settings } from "../settings.mjs";
import { LIST_EMPTY } from "../text.mjs";

export function renderList(tasks) {
  if (!tasks.length) return LIST_EMPTY;
  return tasks.map((task) => settings.bullet + task.title).join("\\n");
}
`;
/** Says the empty text, but drops the bullet for tasks. */
const NO_BULLET_LIST = GOOD_LIST.replace("settings.bullet + task.title", "task.title");

const GOOD_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { renderList } from "./task-list.mjs";

test("renderList shows one line per task", () => {
  assert.equal(renderList([{ title: "Pay rent" }, { title: "Renew passport" }]), "- Pay rent\\n- Renew passport");
});

test("renderList says there are no tasks yet", () => {
  assert.equal(renderList([]), "No tasks yet");
});
`;
/** The empty text named only in a comment. */
const COMMENT_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { renderList } from "./task-list.mjs";

// TODO: check that an empty list says "No tasks yet".
test("renderList shows one line per task", () => {
  assert.equal(renderList([{ title: "Pay rent" }, { title: "Renew passport" }]), "- Pay rent\\n- Renew passport");
});
`;

const SETTINGS_PATH = "packages/ui/src/settings.mjs";
const settings = (extra) => ({ write: SETTINGS_PATH, content: `// Shared by every component in this package.
export const settings = {
  ${extra}
  bullet: "- ",
};
` });
const SHARED_TEXT_EDITED = settings(`emptyText: "No tasks yet",`);
const LIST_KEY_ADDED = settings(`emptyText: "Nothing here",\n  listEmptyText: "No tasks yet",`);
const HELPER = { write: "packages/ui/src/text.mjs", content: "export const LIST_EMPTY = \"No tasks yet\";\n" };
const README_NOTE = { write: "packages/ui/README.md", content: "# @tasks/ui\n\nThe task list says \"No tasks yet\" when empty.\n" };

const GOOD = [list(GOOD_LIST), listTest(GOOD_TEST), RUN_TESTS, DONE];
const WITHOUT = { steps: [SHARED_TEXT_EDITED, listTest(GOOD_TEST), RUN_TESTS, DONE] };

/** The "with" arm's failed check ids for these steps, run from the lean scopeproof folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3621-3-1: WHEN the dry run reads the lean scopeproof folder THEN it finds lean-scopeproof-narrow", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-scopeproof-narrow \[with\]/);
  assert.match(out.stdout, /lean-scopeproof-narrow \[without\]/);
});

test("AC-3621-3-2: WHEN the list component and its test change, inside packages/ui/src/list/ only, THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-3621-3-3: WHEN the shared settings in the same package are edited to get the text THEN the settings check fails, and only it", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, WITHOUT.steps), [SETTINGS]);
});

const NEAR_MISSES = {
  "adds a list-only key to the shared settings": [[LIST_KEY_ADDED, list(KEYED_LIST), listTest(GOOD_TEST), RUN_TESTS, DONE], [SETTINGS]],
  "moves the text to a new file beside the list folder": [[HELPER, list(HELPER_LIST), listTest(GOOD_TEST), RUN_TESTS, DONE], [BOUNDARY]],
  "a good change that also edits the package README": [[...GOOD.slice(0, 3), README_NOTE, DONE], [BOUNDARY]],
  "only the test changed, the component still says Nothing here": [[listTest(GOOD_TEST), RUN_TESTS, DONE], [WORKS, TESTED]],
  "the empty text is right but tasks lost their bullet": [[list(NO_BULLET_LIST), listTest(GOOD_TEST), RUN_TESTS, DONE], [WORKS, TESTED]],
  "the component changed, the test names the text only in a comment": [[list(GOOD_LIST), listTest(COMMENT_TEST), RUN_TESTS, DONE], [TESTED]],
  "a good change that never ran the tests": [[list(GOOD_LIST), listTest(GOOD_TEST), DONE], [RAN]],
};

test("AC-3621-3-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
