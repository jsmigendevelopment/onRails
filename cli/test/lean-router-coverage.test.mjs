// Tests for scripts/lean/router-coverage.mjs (#3058 slice 2): which router default checks were on in the effective
// router configuration, and which had findings, from saved print-config and lint JSON. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { routerCoverage } from "../../scripts/lean/router-coverage.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/router-coverage.mjs", import.meta.url));
const PENDING = "local/router-pending-defaults";
const SSR = "local/router-ssr-query";
const CLIENT = "local/query-client-per-request";

const message = (ruleId) => ({ ruleId, severity: 2, message: "synthetic", line: 1, column: 1 });
const result = (filePath, ...ruleIds) => ({ filePath, messages: ruleIds.map(message) });

/** AC-1913082-1 example: pending defaults and SSR query on, query client per request off; two pending findings. */
const EXAMPLE = {
  config: { rules: { [PENDING]: ["error"], [SSR]: 2, [CLIENT]: "off" } },
  lint: [result("/private/app/src/router.tsx", PENDING, PENDING), result("/private/app/src/routes/index.tsx", SSR)],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

function write(name, input) {
  const dir = tmp("onrails-lean-router-coverage-");
  put(dir, name, JSON.stringify(input));
  return join(dir, name);
}

test("AC-1913082-1: two router checks on and one off, with findings counted per check", () => {
  const file = write("example.json", EXAMPLE);
  const text = run(file);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "router coverage: 2 of 3 checks on (1 with findings, 1 clean), 1 off",
    `  ${PENDING}: on, 2 findings`,
    `  ${SSR}: on, 0 findings`,
    `  ${CLIENT}: off`,
    "",
  ].join("\n"));
  assert.doesNotMatch(text.stdout, /private|router\.tsx/);

  const json = run("--json", file);
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), {
    measured: true,
    unavailable: null,
    checks: 3,
    enabled: 2,
    disabled: 1,
    withFindings: 1,
    clean: 1,
    findings: 2,
    unpairedResults: 1,
    rules: [
      { rule: PENDING, state: "withFindings", findings: 2 },
      { rule: SSR, state: "clean", findings: 0 },
      { rule: CLIENT, state: "disabled", findings: null },
    ],
  });
});

test("AC-1913082-1: a disabled check is never clean and its findings are never credited", () => {
  const r = routerCoverage({
    config: { rules: { [PENDING]: "warn", [SSR]: [0] } },
    lint: [result("src/router.tsx", CLIENT, SSR)],
  });
  assert.deepEqual([r.enabled, r.disabled, r.clean, r.withFindings, r.findings], [1, 2, 1, 0, 0]);
  assert.deepEqual(r.rules.map((row) => row.state), ["clean", "disabled", "disabled"]);
});

test("AC-1913082-1: a router config without its lint result is not credited as clean", () => {
  const r = routerCoverage({ config: EXAMPLE.config, lint: [EXAMPLE.lint[1]] });
  assert.equal(r.measured, false);
  assert.equal(r.unavailable, "noResult");
  assert.deepEqual([r.enabled, r.disabled, r.clean, r.withFindings, r.findings], [0, 0, 0, 0, 0]);
});

test("AC-1913082-2: a missing config, missing lint or fatal parse error is unavailable, outside the denominator", () => {
  const cases = [
    [{ lint: EXAMPLE.lint }, "noConfig"],
    [{ config: null, lint: EXAMPLE.lint }, "noConfig"],
    [{ config: EXAMPLE.config }, "noResult"],
    [{ config: EXAMPLE.config, lint: [{ filePath: "src/router.tsx", messages: [{ ruleId: null, fatal: true, message: "Parsing error" }] }] }, "notLinted"],
  ];
  for (const [input, reason] of cases) {
    const r = routerCoverage(input);
    assert.equal(r.measured, false, reason);
    assert.equal(r.unavailable, reason);
    assert.deepEqual([r.enabled, r.disabled, r.clean, r.withFindings, r.findings], [0, 0, 0, 0, 0], reason);
    assert.ok(r.rules.every((row) => row.state === "unavailable" && row.findings === null), reason);
  }
});

test("AC-1913082-2: the missing case prints unavailable and exits 1, never a pass", () => {
  const file = write("missing.json", { config: EXAMPLE.config, lint: [] });
  const text = run(file);
  assert.equal(text.status, 1, text.stderr);
  assert.equal(text.stdout, "router coverage: unavailable (no lint result for the router), 3 checks not measured\n");
  const json = run("--json", file);
  assert.equal(json.status, 1);
  assert.equal(JSON.parse(json.stdout).measured, false);
});

test("router-coverage: a custom router path pairs, and bad arguments or input exit 2 without echoing values", () => {
  assert.equal(routerCoverage({ file: "app/router.tsx", config: EXAMPLE.config, lint: [result("/x/app/router.tsx")] }).clean, 2);
  assert.equal(run().status, 2);
  assert.equal(run("--json").status, 2);
  assert.equal(run(join(tmp("onrails-lean-router-coverage-"), "absent.json")).status, 2);
  const dir = tmp("onrails-lean-router-coverage-");
  put(dir, "bad.json", "{not json");
  assert.match(run(join(dir, "bad.json")).stderr, /not valid JSON/);
  const twice = run(write("twice.json", { config: EXAMPLE.config, lint: [result("/a/src/router.tsx"), result("/b/src/router.tsx")] }));
  assert.equal(twice.status, 2);
  assert.match(twice.stderr, /more than one lint result/);
  assert.doesNotMatch(twice.stderr, /\/a\//);
  assert.equal(run(write("shape.json", { config: { rules: [] }, lint: [] })).status, 2);
  assert.equal(run(write("lint.json", { config: EXAMPLE.config, lint: {} })).status, 2);
});
