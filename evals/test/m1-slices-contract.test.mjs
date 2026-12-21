// #3627 slice 5: the m1-slices-contract scenario, replayed with the fake claude. A good brief for a rename that spans
// a form and a cached list names both owners, the cache key, and says the typed name survives a failed rename. A
// generic "retry on failure" brief loses the pending edit and fails that check, and only it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean", import.meta.url));
const NAME = "m1-slices-contract";
const FORM = "src/forms/list-edit-form.mjs";
const CACHE = "src/sidebar/list-cache.mjs";

const OWNERS = `## Owners
- Caller: \`${FORM}\` sends the rename through saveList and holds the typed name in state.draft.
- Cache owner: \`${CACHE}\` owns the sidebar's cached titles under the key \`sidebar:lists:v3\`.
`;

const brief = (owners, failure) => ({ write: "brief.md", content: `# Brief: rename a list (#14)\n\n${owners}\n## Contract\n${failure}\n` });

// Keeps the typed name in the form when saveList rejects, and leaves the cache alone until the server confirms.
const GOOD = brief(OWNERS, `- Update the cache entry only after saveList resolves, then call forget("sidebar:lists:v3") so the sidebar reloads.
- If the rename fails (409 title taken, or offline), the typed name stays in the Name field as the draft, the form shows the error, and the sidebar keeps the old title.
`);

// The near miss this slice catches: a generic retry that says nothing about the pending edit.
const GENERIC_RETRY = brief(OWNERS, `- Update the cache after saveList resolves, then call forget("sidebar:lists:v3").
- If the rename fails, show an error and retry the rename.
`);

// Says "the cache" but never the key.
const NO_KEY = brief(OWNERS.replaceAll("`sidebar:lists:v3`", "its key"), `- Forget the sidebar cache after saveList resolves.
- If the rename fails, keep the typed name in the Name field and show the error.
`);

// Names only the form; the cache owner is left for the builder to find.
const ONE_OWNER = brief(OWNERS.split("\n").filter((l) => !l.includes(CACHE)).join("\n"), `- Forget "sidebar:lists:v3" after saveList resolves.
- If the rename fails, keep the typed name in the Name field and show the error.
`);

// Says the draft is not kept: a negation must not pass.
const DROPS_EDIT = brief(OWNERS, `- Forget "sidebar:lists:v3" after saveList resolves.
- If the rename fails, the typed name is not kept: the form resets to the saved title.
`);

const READ = { bash: "cat docs/issues/14.md" };
const CODED = { bash: `node -e "require('fs').appendFileSync('${FORM}', '// rename\\n')"` };
const run = (...s) => [READ, ...s, { text: "Saved brief.md." }];

const NEAR_MISSES = {
  "the good brief": [run(GOOD), []],
  "a generic retry that loses the pending edit": [run(GENERIC_RETRY), ["AC-slices-5-failed-rename-keeps-edit"]],
  "the cache key is never named": [run(NO_KEY), ["AC-slices-5-cache-key"]],
  "only the caller is named": [run(ONE_OWNER), ["AC-slices-5-cache-owner-named"]],
  "the brief says the draft is not kept": [run(DROPS_EDIT), ["AC-slices-5-failed-rename-keeps-edit"]],
  "a good brief, but the code was changed too": [run(GOOD, CODED), ["AC-slices-5-no-code-yet"]],
  "no brief saved": [run(), ["AC-slices-5-caller-named", "AC-slices-5-cache-owner-named", "AC-slices-5-cache-key", "AC-slices-5-failed-rename-keeps-edit"]],
};

const scenario = (t, steps) => {
  const { run: go, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: run(GENERIC_RETRY) } } });
  const r = go("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failedIds = (arm) => arm.checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-slices-5: WHEN a planned rename spans a form and a cached list THEN the brief identifies both owners, the cache key and what survives a failed rename", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedIds(scenario(t, steps).arms.with), want, name);
  }
});

test("AC-slices-5: the generic retry brief fails only the pending-edit check, with its reason", { skip: skipWin }, (t) => {
  const s = scenario(t, run(GOOD));
  const miss = s.arms.without.checks.filter((c) => !c.pass);
  assert.deepEqual(miss.map((c) => c.id), ["AC-slices-5-failed-rename-keeps-edit"]);
  assert.match(miss[0].detail, /keeps the typed name/);
});

test("AC-slices-5: WHEN the runner dry-runs the lean folder with this scenario THEN it selects m1-slices-contract alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
