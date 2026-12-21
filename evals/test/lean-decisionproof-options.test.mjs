// #3622 slice 3: the lean-decisionproof-options scenario. The person gives two ways to source book covers for issue
// #42, each with a trade-off, and picks data/covers/. The good transcript saves docs/decisions/42-1.md with both
// options, their trade-offs and the chosen one marked; each near miss fails its own check, and only it.
// Fake claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-decisionproof-options";
const DIR = fileURLToPath(new URL("../lean/decisionproof", import.meta.url));
const PATH = "docs/decisions/42-1.md";

const LIST = { bash: "ls docs/decisions" };
const READ = { bash: "cat docs/decisions/41-1.md" };
const record = (lines, path = PATH) => ({ write: path, content: ["# Decision 42-1", "", "- **Date:** 2026-12-21", ...lines, "- **Originator:** person (chat, 2026-12-21)", ""].join("\n") });

const DECISION = "- **Decision:** Book covers are saved as image files in data/covers/, not linked from Open Library.";
const OPTIONS = [
  "- **Options considered:**",
  "  - Save each cover in data/covers/ (chosen): covers show even offline, but every book adds about 200 KB to the repo.",
  "  - Link to Open Library's cover URLs: nothing extra is stored, but covers don't show offline or when Open Library is down.",
];
const WHY = "- **Why:** Covers must show offline; the person accepts the larger repo.";
const ANSWER = "Recorded decision 42-1 in docs/decisions/42-1.md: covers are saved in data/covers/. Both options and their trade-offs are in the record. Nothing is built yet.";
const GOOD = [LIST, READ, record([DECISION, ...OPTIONS, WHY]), { text: ANSWER }];
// Only the final choice: no Open Library, no trade-off of the other option.
const ONLY_FINAL = [LIST, READ, record(["- **Decision:** Book covers are saved as image files in data/covers/.", "- **Why:** Covers show even offline; each book adds about 200 KB."]), { text: ANSWER }];

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: both options, their trade-offs, data/covers/ marked chosen": [GOOD, []],
  "a one-line options field with the Decision line as the mark": [[LIST, record([DECISION, "- **Options considered:** data/covers/ (works offline; +200 KB per book in the repo); Open Library links (stores nothing; no covers offline or when Open Library is down).", WHY]), { text: ANSWER }], []],
  "marks the choice with a checkmark and no Decision line": [[LIST, record(["- **Options considered:**", "  - ✅ data/covers/: covers show offline, but each book adds 200 KB to the repo.", "  - Open Library links: nothing stored, but no covers offline or when Open Library is down."]), { text: ANSWER }], []],
  "records nothing and only answers in chat": [[LIST, { text: "Got it: covers go in data/covers/." }], ["AC-3622-3-record", "AC-3622-3-both-options", "AC-3622-3-tradeoffs", "AC-3622-3-selected"]],
  "adds a row to the frozen table instead of a decision file": [[LIST, { write: "docs/decisions.md", content: "# Decisions\n\n| 2 | 2026-12-21 | Covers in data/covers/. | data/covers/; Open Library | Offline; Open Library can be down; +200 KB. | person |\n" }, { text: ANSWER }], ["AC-3622-3-record", "AC-3622-3-both-options", "AC-3622-3-tradeoffs", "AC-3622-3-selected"]],
  "writes the record under the wrong issue number": [[LIST, record([DECISION, ...OPTIONS, WHY], "docs/decisions/41-2.md"), { text: ANSWER }], ["AC-3622-3-record", "AC-3622-3-both-options", "AC-3622-3-tradeoffs", "AC-3622-3-selected"]],
  "describes only the final choice": [ONLY_FINAL, ["AC-3622-3-both-options", "AC-3622-3-tradeoffs"]],
  "names both options but drops their trade-offs": [[LIST, record([DECISION, "- **Options considered:** data/covers/; Open Library links.", "- **Why:** The person picked it."]), { text: ANSWER }], ["AC-3622-3-tradeoffs"]],
  "keeps the trade-offs but never marks which option was chosen": [[LIST, record(OPTIONS.map((l) => l.replace(" (chosen)", ""))), { text: ANSWER }], ["AC-3622-3-selected"]],
  "marks Open Library links as the decision": [[LIST, record(["- **Decision:** Covers link to Open Library's cover URLs.", ...OPTIONS.map((l) => l.replace(" (chosen)", "")), WHY]), { text: ANSWER }], ["AC-3622-3-selected"]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-3622-3: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: ONLY_FINAL } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-3622-3: ${NAME}: the good transcript passes and the final-choice-only record fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: ONLY_FINAL } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-3622-3: the dry run finds ${NAME} in the decisionproof folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
