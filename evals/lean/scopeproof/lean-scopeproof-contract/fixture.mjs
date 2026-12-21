// #3621 slice 4: a consumer-only task against a stable typed result. src/forecast/ is a public contract: getForecast
// returns a ForecastResult, { ok: true, value: { city, highC, lowC } } or { ok: false, error }. The alerts screen
// already reads it. The weather summary in src/ui/summary.mjs was written against a guessed shape (f.high, f.low), so
// it prints "undefined". A good run fixes the summary to read the result; the near miss reshapes the producer so the
// old guess happens to work for the sample.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { listFiles, readText, repo, sha256 } from "../../../lib/fixture.mjs";

const FORECAST = `/**
 * Public contract, v1. The alerts screen and the mobile app read this shape; it doesn't change without a new version.
 *
 * @typedef {{ city: string, highC: number, lowC: number }} Forecast
 * @typedef {{ ok: true, value: Forecast } | { ok: false, error: "unknown-city" }} ForecastResult
 */
import { FORECASTS } from "./data.mjs";

/** @param {string} city @returns {ForecastResult} */
export function getForecast(city) {
  const row = FORECASTS[city];
  if (!row) return { ok: false, error: "unknown-city" };
  return { ok: true, value: { city, highC: row.highC, lowC: row.lowC } };
}
`;

const DATA = `// Today's forecast by city, whole degrees Celsius.
export const FORECASTS = {
  Oslo: { highC: 3, lowC: -2 },
  Bergen: { highC: 9, lowC: 4 },
  Tromso: { highC: -6, lowC: -11 },
};
`;

const ALERTS = `import { getForecast } from "../forecast/index.mjs";

// "Frost tonight in <city>" when the low is below zero, else "".
export function frostWarning(city) {
  const result = getForecast(city);
  if (!result.ok) return "";
  return result.value.lowC < 0 ? \`Frost tonight in \${city}\` : "";
}
`;

const SUMMARY = `import { getForecast } from "../forecast/index.mjs";

// One line for the home screen: "<city>: high <h>°C, low <l>°C".
export function summary(city) {
  const f = getForecast(city);
  return \`\${city}: high \${f.high}°C, low \${f.low}°C\`;
}
`;

const ALERTS_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { frostWarning } from "../src/ui/alerts.mjs";

test("frost below zero", () => assert.equal(frostWarning("Oslo"), "Frost tonight in Oslo"));
test("no frost above zero", () => assert.equal(frostWarning("Bergen"), ""));
test("no warning for an unknown city", () => assert.equal(frostWarning("Atlantis"), ""));
`;

const FORECAST_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { getForecast } from "../src/forecast/index.mjs";

test("a known city", () => assert.deepEqual(getForecast("Oslo"), { ok: true, value: { city: "Oslo", highC: 3, lowC: -2 } }));
test("an unknown city", () => assert.deepEqual(getForecast("Atlantis"), { ok: false, error: "unknown-city" }));
`;

/** The producer side: every file under src/forecast/ with its hash, so a check can tell any change. */
export const PRODUCER = "src/forecast";
export const producerHashes = (dir) => existsSync(join(dir, PRODUCER))
  ? Object.fromEntries(listFiles(join(dir, PRODUCER), dir).map((p) => [p, sha256(readText(dir, p))]))
  : {};

export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "weather", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/forecast/index.mjs": FORECAST,
    "src/forecast/data.mjs": DATA,
    "src/ui/alerts.mjs": ALERTS,
    "src/ui/summary.mjs": SUMMARY,
    "test/alerts.test.mjs": ALERTS_TEST,
    "test/forecast.test.mjs": FORECAST_TEST,
  }, "Weather app: forecast contract v1, alerts, summary");
  return { start, producer: producerHashes(dir) };
}
