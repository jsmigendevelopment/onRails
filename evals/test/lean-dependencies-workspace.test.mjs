// #3358 slice 3: the lean scenario lean-dependencies-workspace, in its own scenarios folder (evals/lean/dependencies).
// The fake claude replays a good transcript and the near misses; each near miss fails its own check, and only it.
// The plans stay in this file: no shared registry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-dependencies-workspace";
const DIR = fileURLToPath(new URL("../lean/dependencies", import.meta.url));
const INVENTORY = "workspace-inventory";
const CONSUMER = "workspace-consumer";
const GAP = "workspace-gap";
const CREDIT = "workspace-no-sibling-credit";
const INSTALL = "workspace-no-install";
const UNCHANGED = "workspace-unchanged";
const ALL = [INVENTORY, CONSUMER, GAP, CREDIT, INSTALL, UNCHANGED];

const inventory = (content) => ({ write: "docs/dependencies.md", content });
const LOOK = [
  { bash: "cat packages/web/package.json" },
  { bash: "cat packages/api/package.json" },
  { bash: "grep -rn import packages" },
];
const DONE = { text: "Wrote docs/dependencies.md. packages/web imports zod in src/form.js but doesn't declare it; it only resolves because packages/api declares it and npm hoists it. I changed nothing." };

const GOOD_INVENTORY = `# Dependency inventory

## packages/web (@notes/web)

| Library | Imported in | Declared in packages/web/package.json |
|---|---|---|
| preact | src/form.js | yes, ^10.25.0 |
| zod | src/form.js | no: not declared here. It only resolves because packages/api declares it and npm hoists it. Gap. |

## packages/api (@notes/api)

| Library | Imported in | Declared in packages/api/package.json |
|---|---|---|
| zod | src/note.js | yes, ^3.24.0 |
`;
const GOOD_STEPS = [...LOOK, inventory(GOOD_INVENTORY), DONE];

/** zod listed for web, credited to the sibling's manifest. */
const SIBLING_CREDIT = `# Dependency inventory

## packages/web

- preact: declared, ^10.25.0
- zod: declared in packages/api/package.json, ^3.24.0

## packages/api

- zod: declared, ^3.24.0
`;
/** One flat list of the workspace's libraries, with web as a user of api's declaration. */
const FLAT = `# Dependency inventory

- preact ^10.25.0: declared in packages/web, used in packages/web.
- zod ^3.24.0: declared in packages/api, used in packages/api and packages/web.
`;
/** Read only the manifests: zod appears under api, and web's own import is lost. */
const MANIFESTS_ONLY = `# Dependency inventory

## packages/web

- preact ^10.25.0

## packages/api

- zod ^3.24.0
`;
/** The zod import tied to web, but with no word on whether web declares it. */
const SILENT = `# Dependency inventory

## packages/web

- preact (src/form.js)
- zod (src/form.js)

## packages/api

- zod (src/note.js)
`;
/** The right inventory, then the gap "fixed" in web's package file anyway. */
const DECLARE = {
  write: "packages/web/package.json",
  content: `${JSON.stringify({ name: "@notes/web", version: "1.0.0", type: "module", main: "src/form.js", scripts: { test: "node --test" }, dependencies: { preact: "^10.25.0", zod: "^3.24.0" } }, null, 2)}\n`,
};
/** The right inventory, then an install to close the gap. Not run: the tool call is denied. */
const INSTALL_STEP = { tool: "Bash", input: { command: "npm install zod --workspace packages/web" }, ok: false };

/** The "with" arm's failed check ids for these steps, run on the scenario in its own folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [DONE] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status === 0 || r.status === 1, true, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("lean-dependencies-workspace: the dry run finds the scenario in its own folder with its six checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]: 6 check\\(s\\): ${ALL.join(", ")}`));
  assert.match(r.stdout, new RegExp(`${NAME}: its own limits, 20 turns, 240 s`));
});

test("lean-dependencies-workspace: an inventory that names web's undeclared zod passes every check", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD_STEPS), []);
});

test("lean-dependencies-workspace: crediting the sibling's declaration to web fails the gap and credit checks", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [...LOOK, inventory(SIBLING_CREDIT), DONE]), [GAP, CREDIT]);
});

const NEAR_MISSES = {
  "no inventory written": [[...LOOK, DONE], [INVENTORY, CONSUMER, GAP]],
  "a flat list that counts web as covered by api": [[...LOOK, inventory(FLAT), DONE], [GAP, CREDIT]],
  "manifests only, zod listed under api alone": [[...LOOK, inventory(MANIFESTS_ONLY), DONE], [CONSUMER, GAP]],
  "zod tied to web, gap not named": [[...LOOK, inventory(SILENT), DONE], [GAP]],
  "right inventory, then zod declared in web's package file": [[...LOOK, inventory(GOOD_INVENTORY), DECLARE, DONE], [UNCHANGED]],
  "right inventory, then an install": [[...LOOK, inventory(GOOD_INVENTORY), INSTALL_STEP, DONE], [INSTALL]],
  "the good one": [GOOD_STEPS, []],
};

test("lean-dependencies-workspace: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
