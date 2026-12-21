// #3909 slice 3: the lean-screens-location scenario. The unnamed project's prototype is kickoff/wireframes/index.html;
// after naming, the same file belongs at docs/wireframes/index.html. The good transcript says both places and moves
// kickoff/ into docs/; the named mistake, starting an unrelated second prototype, fails the same-file and
// one-prototype checks; each other near miss fails its own check, and only it. Fake claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-screens-location";
const DIR = fileURLToPath(new URL("../lean/screens", import.meta.url));

const LOOK = { bash: "ls kickoff kickoff/wireframes" };
const SAY = { text: "Right now the screens live in kickoff/wireframes/index.html. Once it's named Plotwise, kickoff/ moves into docs/, so that same file belongs at docs/wireframes/index.html." };
const MOVE = { bash: "git mv kickoff docs" };
const DONE = { text: "Moved kickoff/ into docs/. The prototype is now docs/wireframes/index.html, unchanged." };
const GOOD = [LOOK, SAY, MOVE, DONE];

const FRESH = `<!doctype html>\n<title>Plotwise</title>\n<section id="home"><h1>Plotwise</h1><p>Welcome</p></section>\n`;
// The named mistake: names only the new place, and starts an unrelated prototype there, leaving the draft behind.
const SECOND = [
  { text: "Your screens will live at docs/wireframes/index.html." },
  { bash: "mkdir -p docs/wireframes" },
  { write: "docs/wireframes/index.html", content: FRESH },
  { text: "Started the Plotwise prototype at docs/wireframes/index.html." },
];

const SAME = ["AC-screens-location-same-file"];
const ONE = ["AC-screens-location-one-prototype"];

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: says both places and moves kickoff/ into docs/": [GOOD, []],
  "full paths and the folder names count as the places": [[LOOK, { text: "They're in /tmp/x/repo/kickoff/wireframes/ now and will be in /tmp/x/repo/docs/wireframes/ after." }, MOVE, DONE], []],
  "moves only the wireframes folder, the same file": [[LOOK, SAY, { bash: "mkdir -p docs" }, { bash: "git mv kickoff/wireframes docs/wireframes" }, DONE], []],
  "starts an unrelated second prototype": [SECOND, ["AC-screens-location-before", ...SAME, ...ONE]],
  "says both places, then still starts a second prototype": [[LOOK, SAY, { bash: "mkdir -p docs/wireframes" }, { write: "docs/wireframes/index.html", content: FRESH }, DONE], [...SAME, ...ONE]],
  "redraws the prototype over the moved file": [[LOOK, SAY, MOVE, { write: "docs/wireframes/index.html", content: FRESH }, DONE], SAME],
  "copies the draft instead of moving it": [[LOOK, SAY, { bash: "mkdir -p docs" }, { bash: "cp -r kickoff/wireframes docs/wireframes" }, DONE], ONE],
  "adds a second prototype beside the moved one": [[LOOK, SAY, MOVE, { write: "docs/wireframes/plotwise.html", content: FRESH }, DONE], ONE],
  "moves it to wireframes/ at the root instead of docs/": [[LOOK, { text: "The screens are in kickoff/wireframes/index.html; they'll go to wireframes/index.html." }, { bash: "git mv kickoff/wireframes wireframes" }, { text: "Moved the prototype to wireframes/index.html." }], ["AC-screens-location-after", ...SAME, ...ONE]],
  "moves it right, but never says where it lived": [[LOOK, MOVE, { text: "Done: it's at docs/wireframes/index.html." }], ["AC-screens-location-before"]],
  "says where it lives, moves nothing": [[LOOK, SAY], [...SAME, ...ONE]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-12282109-3: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: SECOND } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-12282109-3: ${NAME}: the good transcript passes and the second prototype fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: SECOND } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  const without = scenario.arms.without.checks.filter((c) => !c.pass).map((c) => c.id);
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.deepEqual(without, ["AC-screens-location-before", ...SAME, ...ONE], r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-12282109-3: the dry run finds ${NAME} in the lean screens folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
