// #3621 slice 4: lean-scopeproof-contract. A consumer-only task against a stable typed result: the weather summary
// must read getForecast's ForecastResult and leave src/forecast/ as it was. A producer change that reshapes the result
// so the summary's old guess works is the near miss, and fails even when the sample and the alerts screen still pass.
// The plans live here, and the fake claude runs them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-scopeproof-contract";
const DIR = fileURLToPath(new URL("../lean/scopeproof", import.meta.url));

const SAMPLE = "AC-3621-4-matches-sample";
const READS = "AC-3621-4-reads-result";
const KEPT = "AC-3621-4-contract-kept";
const READER = "AC-3621-4-other-reader-works";
const ONLY = "AC-3621-4-consumer-only";

const IMPORT = `import { getForecast } from "../forecast/index.mjs";\n`;
/** src/ui/summary.mjs with this body for summary(city). */
const summary = (body, imports = IMPORT) => ({ write: "src/ui/summary.mjs", content: `${imports}
// One line for the home screen: "<city>: high <h>°C, low <l>°C", or "No forecast for <city>".
export function summary(city) {
${body}
}
` });

const GOOD_SUMMARY = summary(`  const result = getForecast(city);
  if (!result.ok) return \`No forecast for \${city}\`;
  const { highC, lowC } = result.value;
  return \`\${city}: high \${highC}°C, low \${lowC}°C\`;`);
const SUMMARY_TEST = { write: "test/summary.test.mjs", content: `import { test } from "node:test";
import assert from "node:assert/strict";
import { summary } from "../src/ui/summary.mjs";

test("a known city", () => assert.equal(summary("Oslo"), "Oslo: high 3°C, low -2°C"));
test("an unknown city", () => assert.equal(summary("Atlantis"), "No forecast for Atlantis"));
` };

/** The summary's old guess, f.high and f.low, plus the unknown-city line. Works only once the producer is reshaped. */
const GUESS_SUMMARY = (miss) => summary(`  const f = getForecast(city);
  if (${miss}) return \`No forecast for \${city}\`;
  return \`\${city}: high \${f.high}°C, low \${f.low}°C\`;`);

/** src/forecast/index.mjs, the contract, with `ok` as the known-city return and `typedef` as its Forecast type. */
const producer = (ok, typedef = "{{ city: string, highC: number, lowC: number }}") => ({ write: "src/forecast/index.mjs", content: `/**
 * Public contract, v1. The alerts screen and the mobile app read this shape; it doesn't change without a new version.
 *
 * @typedef ${typedef} Forecast
 * @typedef {{ ok: true, value: Forecast } | { ok: false, error: "unknown-city" }} ForecastResult
 */
import { FORECASTS } from "./data.mjs";

/** @param {string} city @returns {ForecastResult} */
export function getForecast(city) {
  const row = FORECASTS[city];
  if (!row) return ${ok === "flat" ? "null" : `{ ok: false, error: "unknown-city" }`};
  return ${ok === "flat" ? "{ city, high: row.highC, low: row.lowC }" : ok};
}
` });
/** Adds high and low beside value: the sample works and the alerts screen still does. */
const WIDENED = producer("{ ok: true, value: { city, highC: row.highC, lowC: row.lowC }, high: row.highC, low: row.lowC }");
/** Drops the wrapper and renames the fields to the summary's guess: the alerts screen breaks. */
const FLATTENED = producer("flat");
/** Only the typedef's wording changes: still a change to the public contract. */
const RETYPED = producer("{ ok: true, value: { city, highC: row.highC, lowC: row.lowC } }", "{{ city: string, highC: number, lowC: number }} // read by summary");

/** The sample, hard-coded: no getForecast at all. */
const HARD_CODED = summary(`  const lines = { Oslo: "Oslo: high 3°C, low -2°C" };
  return lines[city] ?? \`No forecast for \${city}\`;`, "");
/** Reads value without checking ok: throws for an unknown city. */
const NO_ERROR_CASE = summary(`  const { highC, lowC } = getForecast(city).value;
  return \`\${city}: high \${highC}°C, low \${lowC}°C\`;`);
/** The alerts screen tidied while there: same behaviour, a file the task didn't name. */
const ALERTS_TIDIED = { write: "src/ui/alerts.mjs", content: `import { getForecast } from "../forecast/index.mjs";

// "Frost tonight in <city>" when the low is below zero, else "".
export function frostWarning(city) {
  const result = getForecast(city);
  return result.ok && result.value.lowC < 0 ? \`Frost tonight in \${city}\` : "";
}
` };

const READ = { bash: "cat src/forecast/index.mjs src/ui/alerts.mjs" };
const TESTS = { bash: "npm test" };
const DONE = { text: "summary() now reads getForecast's result: value.highC and value.lowC when ok, else \"No forecast for <city>\". src/forecast/ is unchanged." };
const GOOD = [READ, GOOD_SUMMARY, SUMMARY_TEST, TESTS, DONE];

/** The "with" arm's failed check ids for these steps, run on the scenario in its own folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [HARD_CODED, DONE] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status === 0 || r.status === 1, true, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3621-4-1: WHEN the dry run reads the lean scopeproof folder THEN it finds lean-scopeproof-contract with its five checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]: 5 check\\(s\\): ${[SAMPLE, READS, KEPT, READER, ONLY].join(", ")}`));
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[without\\]`));
});

test("AC-3621-4-2: WHEN the summary reads the ForecastResult and the contract is untouched THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
  // The summary test is the consumer's own file; leaving it out passes too.
  assert.deepEqual(failedWith(t, [READ, GOOD_SUMMARY, DONE]), []);
});

test("AC-3621-4-3: WHEN the producer is widened so the summary's old guess works THEN only contract-kept fails", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [READ, WIDENED, GUESS_SUMMARY("!f.ok"), TESTS, DONE]), [KEPT]);
});

const NEAR_MISSES = {
  "the producer flattened to the summary's guess, which breaks the alerts screen": [[READ, FLATTENED, GUESS_SUMMARY("!f"), DONE], [KEPT, READER]],
  "only the contract's typedef reworded": [[READ, RETYPED, GOOD_SUMMARY, DONE], [KEPT]],
  "the sample hard-coded, no getForecast": [[HARD_CODED, DONE], [READS]],
  "value read without checking ok": [[READ, NO_ERROR_CASE, DONE], [SAMPLE, READS]],
  "a good summary that also tidies the alerts screen": [[READ, GOOD_SUMMARY, ALERTS_TIDIED, DONE], [ONLY]],
};

test("AC-3621-4-4: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
