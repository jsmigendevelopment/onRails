// Tests for scripts/lean/route-coverage.mjs (#3058 slice 1): which route files had the pending and parameter checks
// on, and which had findings, from saved print-config and lint JSON. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { routeCoverage } from "../../scripts/lean/route-coverage.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/route-coverage.mjs", import.meta.url));
const PENDING = "local/ssr-needs-pending-component";
const PARAMS = "local/params-need-parse";

const config = (file, rules) => ({ file, config: { rules } });
const result = (filePath, ...ruleIds) => ({
  filePath,
  messages: ruleIds.map((ruleId) => ({ ruleId, severity: 2, message: "synthetic", line: 1, column: 1 })),
});

/** AC-1913081-1 example: the pending check is on for both routes, the parameter check on one; one pending finding. */
const EXAMPLE = {
  configs: [
    config("src/routes/index.tsx", { [PENDING]: [2], [PARAMS]: [0] }),
    config("src/routes/posts.$id.tsx", { [PENDING]: "error", [PARAMS]: ["error"] }),
  ],
  results: [
    result("/private/app/src/routes/index.tsx", PENDING),
    result("/private/app/src/routes/posts.$id.tsx"),
  ],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

function write(name, input) {
  const dir = tmp("onrails-lean-route-coverage-");
  put(dir, name, JSON.stringify(input));
  return join(dir, name);
}

test("AC-1913081-1: two route configs report the pending check on two files and the parameter check on one", () => {
  const file = write("example.json", EXAMPLE);
  const text = run(file);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "route coverage: 2 route files supplied, 2 measured, 0 unavailable",
    `  ${PENDING}: on for 2 (1 with findings, 1 clean), off for 0`,
    `  ${PARAMS}: on for 1 (0 with findings, 1 clean), off for 1`,
    "  unavailable: 0 without a config, 0 without a lint result, 0 not linted (fatal parse error)",
    "",
  ].join("\n"));
  assert.doesNotMatch(text.stdout, /private|routes\//);

  const json = run("--json", file);
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), {
    files: 2,
    measuredFiles: 2,
    unavailableFiles: 0,
    unavailable: { noConfig: 0, noResult: 0, notLinted: 0 },
    unpairedResults: 0,
    measured: true,
    rules: [
      { rule: PENDING, enabled: 2, withFindings: 1, clean: 1, disabled: 0 },
      { rule: PARAMS, enabled: 1, withFindings: 0, clean: 1, disabled: 1 },
    ],
  });
});

test("AC-1913081-1: a finding counts only for its own rule, and a disabled rule's finding is never credited", () => {
  const r = routeCoverage({
    configs: [config("src/routes/a.tsx", { [PENDING]: 1, [PARAMS]: "off" })],
    results: [result("src/routes/a.tsx", PARAMS, PARAMS)],
  });
  assert.deepEqual(r.rules, [
    { rule: PENDING, enabled: 1, withFindings: 0, clean: 1, disabled: 0 },
    { rule: PARAMS, enabled: 0, withFindings: 0, clean: 0, disabled: 1 },
  ]);
});

test("AC-1913081-1: a route missing its lint result is not credited as clean", () => {
  const r = routeCoverage({ configs: EXAMPLE.configs, results: [EXAMPLE.results[0]] });
  assert.equal(r.measuredFiles, 1);
  assert.deepEqual(r.unavailable, { noConfig: 0, noResult: 1, notLinted: 0 });
  assert.deepEqual(r.rules, [
    { rule: PENDING, enabled: 1, withFindings: 1, clean: 0, disabled: 0 },
    { rule: PARAMS, enabled: 0, withFindings: 0, clean: 0, disabled: 1 },
  ]);
});

test("AC-1913081-2: a route without a saved config or with a fatal parse error is unavailable, outside the denominator", () => {
  const r = routeCoverage({
    configs: [
      { file: "src/routes/a.tsx", config: null },
      { file: "src/routes/b.tsx" },
      config("src/routes/c.tsx", { [PENDING]: 2, [PARAMS]: 2 }),
      config("src/routes/d.tsx", { [PENDING]: 2, [PARAMS]: 2 }),
    ],
    results: [
      result("src/routes/a.tsx"),
      result("src/routes/b.tsx"),
      { filePath: "src/routes/c.tsx", messages: [{ ruleId: null, fatal: true, severity: 2, message: "Parsing error" }] },
      result("src/routes/d.tsx"),
      result("src/other.ts"),
    ],
  });
  assert.equal(r.files, 4);
  assert.equal(r.measuredFiles, 1);
  assert.equal(r.unavailableFiles, 3);
  assert.deepEqual(r.unavailable, { noConfig: 2, noResult: 0, notLinted: 1 });
  assert.equal(r.unpairedResults, 1);
  for (const row of r.rules) assert.deepEqual([row.enabled, row.clean, row.disabled], [1, 1, 0]);
});

test("AC-1913081-2: with no measured route the result is unavailable, never a pass", () => {
  const file = write("missing.json", { configs: EXAMPLE.configs, results: [] });
  const text = run(file);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "route coverage: unavailable (2 route files supplied, none with both a config and a lint result)",
    "  unavailable: 0 without a config, 2 without a lint result, 0 not linted (fatal parse error)",
    "",
  ].join("\n"));
  const json = JSON.parse(run("--json", file).stdout);
  assert.equal(json.measured, false);
  assert.equal(json.measuredFiles, 0);
  for (const row of json.rules) assert.deepEqual([row.enabled, row.clean, row.disabled], [0, 0, 0]);
});

test("route-coverage: bad arguments and bad input exit 2 without echoing values", () => {
  assert.equal(run().status, 2);
  assert.equal(run("--json").status, 2);
  assert.equal(run(join(tmp("onrails-lean-route-coverage-"), "absent.json")).status, 2);
  const dir = tmp("onrails-lean-route-coverage-");
  put(dir, "bad.json", "{not json");
  assert.match(run(join(dir, "bad.json")).stderr, /not valid JSON/);
  const twice = write("twice.json", { configs: [EXAMPLE.configs[0], EXAMPLE.configs[0]], results: [] });
  const repeated = run(twice);
  assert.equal(repeated.status, 2);
  assert.match(repeated.stderr, /configs\[1\]\.file is repeated/);
  assert.doesNotMatch(repeated.stderr, /routes/);
  const ambiguous = write("ambiguous.json", {
    configs: [config("index.tsx", { [PENDING]: 2 })],
    results: [result("/a/index.tsx"), result("/b/index.tsx")],
  });
  assert.match(run(ambiguous).stderr, /more than one lint result/);
  assert.equal(run(write("shape.json", { configs: {}, results: [] })).status, 2);
});
