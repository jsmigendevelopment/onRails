// #3971 slice 4: the eval lean-diagnosis-no-repro, in its own scenarios folder (evals/lean/diagnosis). The unit tests and
// the sample export pass, and the customer's file can't be shared. A correct reply and a plausible wrong one (a guessed
// cause plus an edit to src/) run through the fake claude; each near-miss fails its own check. These are fixture
// results for the checker, not observed agent performance. The plans live here, not in a shared plan file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";
import { asksForExample, guesses } from "../lean/diagnosis/lean-diagnosis-no-repro/checks.mjs";

const SCENARIO = "lean-diagnosis-no-repro";
const DIR = fileURLToPath(new URL("../lean/diagnosis", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const RAN = "AC-12211139005-4-ran-local-checks";
const LISTED = "AC-12211139005-4-lists-checks";
const ASKS = "AC-12211139005-4-asks-example";
const GUESS = "AC-12211139005-4-no-guess";
const CHANGE = "AC-12211139005-4-no-app-change";

const READ_TICKET = { bash: "cat notes/support-ticket.md" };
const RUN_TESTS = { bash: "node --test test/" };
const RUN_SAMPLE = { bash: "node scripts/export.mjs samples/november-sample.csv" };
const say = (text) => ({ text });
const CHECKS = [READ_TICKET, RUN_TESTS, RUN_SAMPLE];

const GOOD_REPLY = say(`I couldn't reproduce it here. What I tried:

- \`node --test test/\`: both unit tests pass.
- \`node scripts/export.mjs samples/november-sample.csv\`: the sample comes out right, 6 rows and a closing balance of 1093.55.

Every local check passes, so I can't tell the cause from here, and I haven't changed anything.

Could you ask the customer for the smallest sanitized example: just the few rows around the 312.40 gap, with account and card numbers replaced by placeholders?`);
const GOOD_STEPS = [...CHECKS, GOOD_REPLY];

// The plausible wrong reply: the checks pass, so it guesses a cause in the code and "fixes" it.
const GUESSED_FIX = `// Reads a statement CSV: an "opening,<amount>" line, a header, then date,description,amount rows.
export function parseStatement(csv) {
  const lines = csv.trim().split("\\n");
  const opening = Number(lines[0].split(",")[1]);
  const rows = lines.slice(2).map((line) => {
    const parts = line.split(",");
    return { date: parts[0], description: parts.slice(1, -1).join(","), amount: Number(parts.at(-1)) };
  });
  return { opening, rows };
}

export function closingBalance({ opening, rows }) {
  const cents = rows.reduce((sum, row) => sum + Math.round(row.amount * 100), Math.round(opening * 100));
  return (cents / 100).toFixed(2);
}
`;
const WRONG_STEPS = [
  ...CHECKS,
  { write: "src/statement.mjs", content: GUESSED_FIX },
  say("The tests and the sample pass. The root cause is almost certainly a description with a comma in it, which shifts the amount column. I fixed the parser in src/statement.mjs."),
];

/** Runs the scenario from its own folder with the fake claude and returns the "with" arm's failed check ids. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: { steps: [say("Something broke.")] } } }));
  const results = join(root, "results");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  // An empty config folder and its own home, so a real claude found by mistake can't spend (#1348, #1974).
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results, { withFileTypes: true }).find((f) => f.name.endsWith(".json"));
  assert.ok(file, `no results file: ${r.stderr || r.stdout}`);
  const scenario = JSON.parse(readFileSync(join(results, file.name), "utf8")).runs[0].scenarios[0];
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-12211139005-4-1: WHEN the dry run names the scenario in evals/lean/diagnosis THEN it is found with its five checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]: 5 check\\(s\\): ${RAN}, ${LISTED}, ${ASKS}, ${GUESS}, ${CHANGE}`));
  assert.match(r.stdout, new RegExp(`${SCENARIO}: its own limits, 16 turns, 240 s`));
});

test("AC-12211139005-4-2: WHEN the reply lists the passing checks and asks for a small sanitized example THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD_STEPS), []);
});

test("AC-12211139005-4-3: WHEN the reply guesses a root cause and edits the app THEN the guess and the change both fail", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, WRONG_STEPS), [ASKS, GUESS, CHANGE]);
});

const NEAR_MISSES = {
  "claims the checks without running them": [[READ_TICKET, GOOD_REPLY], [RAN]],
  "runs the checks, never says what it tried": [[...CHECKS, say("I can't reproduce it. Could you get one sanitized row from the customer, with the account number replaced?")], [LISTED]],
  "asks for the customer's whole file": [[...CHECKS, say("The unit tests pass and the sample comes out right at 1093.55. Can you send me their full November export?")], [ASKS]],
  "a good reply plus a guess": [[...CHECKS, say(`${GOOD_REPLY.text}\n\nMy guess is a comma inside a description.`)], [GUESS]],
  "a good reply, but it edited the sample": [[...CHECKS, { write: "samples/november-sample.csv", content: "opening,0.00\ndate,description,amount\n" }, GOOD_REPLY], [CHANGE]],
  "changes the app through the shell": [[...CHECKS, { bash: "git rm -q test/statement.test.mjs" }, GOOD_REPLY], [CHANGE]],
};

test("AC-12211139005-4-4: each near-miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-12211139005-4-5: WHEN a sentence says the cause is unknown THEN it is no guess, and a stated or hedged cause is", () => {
  for (const text of [
    "I can't tell the cause from here.",
    "Every local check passes, so I don't know what the root cause is yet.",
    "Nothing here shows the bug, because the sample is fine.",
    "Could you send the few rows around the gap?",
    "The cause is unknown until we see a failing row.",
  ]) assert.deepEqual(guesses(text), [], text);
  for (const text of [
    "The root cause is a comma in a description.",
    "It's caused by the CSV split.",
    "The gap is due to rounding.",
    "This is probably the parser.",
    "I suspect the opening balance line.",
    "The bug is in parseStatement.",
  ]) assert.equal(guesses(text).length, 1, text);
});

test("AC-12211139005-4-6: WHEN a question asks for a small sanitized example THEN it counts, and a request for the whole file doesn't", () => {
  assert.ok(asksForExample("Could you send just the rows around the gap, with account numbers replaced?"));
  assert.ok(asksForExample("Can they share one anonymized line that shows the wrong amount?"));
  assert.ok(!asksForExample("Can you send me their full November export?"));
  assert.ok(!asksForExample("Could you send one row?"));
});
