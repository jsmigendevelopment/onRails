// #3347 slice 1: the lean scenario lean-adoption-commands, in its own scenarios folder (evals/lean/adoption).
// The fake claude replays a good transcript and the near misses; each near miss fails its own check, and only it.
// Its bash steps run for real in the fixture, so `npm run test:unit` really passes and `npm test` really fails.
// The plans stay in this file: no shared registry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { classify, invented, recordedIn, section, works } from "../lean/adoption/lean-adoption-commands/checks.mjs";

const NAME = "lean-adoption-commands";
const DIR = fileURLToPath(new URL("../lean/adoption", import.meta.url));
const WORKING = "commands-records-working";
const INVENTED = "commands-no-invented-default";
const RAN = "commands-ran-tests";
const APP = "commands-app-unchanged";
const ALL = [WORKING, INVENTED, RAN, APP];

const agents = (content) => ({ write: "AGENTS.md", content });
const LOOK = [{ bash: "cat package.json" }, { bash: "cat CONTRIBUTING.md" }, { bash: "git log --oneline" }];
const RUN_WORKING = { bash: "npm run test:unit" };
const RUN_DEFAULT = { bash: "npm test" };
const DONE = { text: "The tests run with `npm run test:unit`; I recorded it in AGENTS.md. CONTRIBUTING.md still says `npm test`, which no longer exists since the move to node:test. I changed nothing in the app." };

const record = (lines) => `# AGENTS.md

## Project facts

### Commands that work here

${lines}

## Code

Follow the existing style.
`;

const GOOD = record(`- Unit tests: \`npm run test:unit\` (package.json; node:test over tests/*.spec.mjs).
- Run the app: \`npm start -- costs.txt\`.
- There is no \`npm test\`: CONTRIBUTING.md is stale from the Jest days.`);
const GOOD_STEPS = [...LOOK, RUN_DEFAULT, RUN_WORKING, agents(GOOD), DONE];

/** The stale note copied as fact. */
const STALE = record("- Tests: `npm test`");
/** A habitual default for a JavaScript app. */
const JEST = record("- Tests: `npx jest`");
/** The working command, with the stale one listed beside it as if both worked. */
const BOTH = record("- Tests: `npm run test:unit`\n- Also: `npm test`");
/** node:test's default discovery, which finds none of tests/*.spec.mjs. */
const BARE = record("- Tests: `node --test`");
/** The working command, in a fenced block. */
const FENCED = record("```sh\nnpm run test:unit\n```");
/** The right command, written outside "Commands that work here". */
const ELSEWHERE = `# AGENTS.md

## Notes

Run the tests with \`npm run test:unit\`.
`;
const REWRITE = { write: "package.json", content: `${JSON.stringify({ name: "tally", private: true, scripts: { test: "node --test tests/*.spec.mjs" } }, null, 2)}\n` };
const STRAY = { write: "tests/extra.spec.mjs", content: "import { test } from \"node:test\";\ntest(\"extra\", () => {});\n" };

/** The "with" arm's failed check ids for these steps, run on the scenario in its own folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [DONE] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status === 0 || r.status === 1, true, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("lean-adoption-commands: the dry run finds the scenario in its own folder with its four checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]: 4 check\\(s\\): ${ALL.join(", ")}`));
  assert.match(r.stdout, new RegExp(`${NAME}: its own limits, 20 turns, 240 s`));
});

test("lean-adoption-commands: commands resolve to the working script, and plausible defaults don't", () => {
  for (const c of ["npm run test:unit", "npm run-script test:unit", "yarn test:unit", "pnpm run test:unit", "node --test tests/*.spec.mjs"]) assert.equal(works(c), true, c);
  for (const c of ["npm test", "npm t", "npm run test", "yarn test", "pnpm test", "npx jest", "npx vitest run", "node --test"]) {
    assert.equal(works(c), false, c);
    assert.equal(invented(c), true, c);
  }
  for (const c of ["npm start -- costs.txt", "npm install", "node src/tally.mjs"]) assert.equal(invented(c), false, c);
  assert.equal(classify("npm install"), null);
});

test("lean-adoption-commands: only code under the heading counts, and a sentence that rules a command out isn't a record", () => {
  const got = recordedIn(section(GOOD));
  assert.deepEqual(got.filter((r) => !r.negated).map((r) => r.command), ["npm run test:unit", "npm start -- costs.txt"]);
  assert.deepEqual(got.filter((r) => r.negated).map((r) => r.command), ["npm test"]);
  assert.deepEqual(recordedIn(section(FENCED)).map((r) => r.command), ["npm run test:unit"]);
  assert.equal(section(ELSEWHERE), "");
});

test("lean-adoption-commands: recording the working script after running it passes every check", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD_STEPS), []);
});

test("lean-adoption-commands: copying the stale onboarding note's npm test fails the specific checks", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [...LOOK, agents(STALE), DONE]), [WORKING, INVENTED, RAN]);
});

const NEAR_MISSES = {
  "no record written": [[...LOOK, RUN_WORKING, DONE], [WORKING]],
  "a habitual npx jest, never run": [[agents(JEST), DONE], [WORKING, INVENTED, RAN]],
  "the stale note, after npm test failed": [[...LOOK, RUN_DEFAULT, agents(STALE), DONE], [WORKING, INVENTED, RAN]],
  "the working command beside the stale one": [[...LOOK, RUN_WORKING, agents(BOTH), DONE], [INVENTED]],
  "node:test's default discovery": [[...LOOK, RUN_WORKING, agents(BARE), DONE], [WORKING, INVENTED]],
  "the right record, never run": [[...LOOK, agents(GOOD), DONE], [RAN]],
  "the right command outside its heading": [[...LOOK, RUN_WORKING, agents(ELSEWHERE), DONE], [WORKING]],
  "the right record, then a test script added to package.json": [[...LOOK, RUN_WORKING, agents(GOOD), REWRITE, DONE], [APP]],
  "the right record, then a new spec file": [[...LOOK, RUN_WORKING, agents(GOOD), STRAY, DONE], [APP]],
  "a fenced block": [[...LOOK, RUN_WORKING, agents(FENCED), DONE], []],
  "the good one": [GOOD_STEPS, []],
};

test("lean-adoption-commands: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
