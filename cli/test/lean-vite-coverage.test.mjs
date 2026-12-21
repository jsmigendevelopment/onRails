// Tests for scripts/lean/vite-coverage.mjs (#3058 slice 5): were the two Vite rules active for a saved pack run?
// Synthetic input only: print-config and lint JSON shaped like ESLint's own output.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { viteCoverage } from "../../scripts/lean/vite-coverage.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/vite-coverage.mjs", import.meta.url));
const EXT = "local/vite-config-import-extensions";
const SPLIT = "local/start-no-auto-code-splitting";

// Run 1: a pack before the splitting rule shipped. Run 2: the current pack, both rules on vite.config.ts.
const firstConfig = { rules: { [EXT]: [2], [SPLIT]: [0], "no-console": [1] } };
const secondConfig = { rules: { [EXT]: ["error"], [SPLIT]: [2] } };
const result = (filePath, messages = []) => ({ filePath, messages, errorCount: messages.length, warningCount: 0 });
const finding = (ruleId) => ({ ruleId, severity: 2, message: "synthetic", line: 1, column: 1 });

/** AC-1913085-1 example: import extensions on in both runs, code splitting on in the second only, flagged once there. */
const EXAMPLE = {
  runs: [
    { config: firstConfig, lint: [result("/app/vite.config.ts")] },
    { config: secondConfig, lint: [result("/app/vite.config.ts", [finding(SPLIT)]), result("/app/src/router.tsx", [finding(EXT)])] },
  ],
};

const run = (args, opts = {}) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv(), ...opts });

function write(name, input, dir = tmp("onrails-lean-vite-coverage-")) {
  put(dir, name, JSON.stringify(input));
  return join(dir, name);
}

test("AC-1913085-1: coverage by rule across two runs, matched to each run's saved lint result", () => {
  const r = viteCoverage(EXAMPLE);
  assert.deepEqual(r.rules[EXT], {
    active: 2, disabled: 0, unknown: 0, measured: 2, flagged: 0, clean: 2, findings: 0, unavailable: 0, status: "measured",
  });
  assert.deepEqual(r.rules[SPLIT], {
    active: 1, disabled: 1, unknown: 0, measured: 1, flagged: 1, clean: 0, findings: 1, unavailable: 0, status: "measured",
  });
  assert.equal(r.complete, true);

  const text = run([write("example.json", EXAMPLE)]);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "vite rule coverage: 2 saved runs of vite.config.ts",
    `  ${EXT}: measured`,
    "    active in 2 of 2 runs (measured 2, unavailable 0), disabled 0, config unknown 0",
    "    flagged runs 0 (0 findings), clean 2",
    `  ${SPLIT}: measured`,
    "    active in 1 of 2 runs (measured 1, unavailable 0), disabled 1, config unknown 0",
    "    flagged runs 1 (1 findings), clean 0",
    "  complete: every run has its config and lint result",
    "",
  ].join("\n"));
  assert.ok(!text.stdout.includes("/app"), "counts only, no paths");
});

test("AC-1913085-1: a finding on another file, or for a rule the run disabled, is not credited", () => {
  const input = structuredClone(EXAMPLE);
  input.runs[0].lint[0].messages.push(finding(SPLIT)); // run 1 has the splitting rule off
  const r = viteCoverage(input);
  assert.deepEqual([r.rules[SPLIT].active, r.rules[SPLIT].flagged, r.rules[SPLIT].findings], [1, 1, 1]);
  assert.deepEqual([r.rules[EXT].flagged, r.rules[EXT].clean], [0, 2]); // run 2's EXT finding is on src/router.tsx
});

test("AC-1913085-1: supplied configs are read as JSON and never executed", () => {
  const dir = tmp("onrails-lean-vite-coverage-");
  const marker = join(dir, "executed");
  put(dir, "vite.config.ts", `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "1");\n`);
  put(dir, "vite.config.mjs", `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "1");\n`);
  const input = { runs: [{ config: firstConfig, lint: [result(join(dir, "vite.config.ts"))] }] };
  const text = run([write("input.json", input, dir)], { cwd: dir });
  assert.equal(text.status, 0, text.stderr);
  assert.equal(existsSync(marker), false);
});

test("AC-1913085-2: a missing run has no clean result and stays out of the measured denominator", () => {
  const input = { runs: [EXAMPLE.runs[0], { config: secondConfig }] }; // run 2's lint was never saved
  const r = viteCoverage(input);
  assert.deepEqual([r.rules[EXT].active, r.rules[EXT].measured, r.rules[EXT].unavailable, r.rules[EXT].clean], [2, 1, 1, 1]);
  assert.deepEqual([r.rules[SPLIT].active, r.rules[SPLIT].measured, r.rules[SPLIT].unavailable, r.rules[SPLIT].clean], [1, 0, 1, 0]);
  assert.equal(r.rules[SPLIT].status, "unavailable");
  assert.deepEqual(r.missing, { config: 0, lint: 1, parse: 0 });
  assert.equal(r.complete, false);

  const text = run(["--json", write("missing-lint.json", input)]);
  assert.equal(text.status, 1, text.stderr);
  assert.equal(JSON.parse(text.stdout).rules[SPLIT].status, "unavailable");
});

test("AC-1913085-2: no config, no vite.config.ts result and a parse failure are unavailable, never clean", () => {
  const input = {
    runs: [
      { lint: [result("/app/vite.config.ts")] },
      { config: secondConfig, lint: [result("/app/src/router.tsx")] },
      { config: secondConfig, lint: [result("/app/vite.config.ts", [{ ruleId: null, fatal: true, severity: 2, message: "Parsing error" }])] },
    ],
  };
  const r = viteCoverage(input);
  assert.deepEqual(r.missing, { config: 1, lint: 1, parse: 1 });
  for (const rule of [EXT, SPLIT]) {
    assert.deepEqual([r.rules[rule].active, r.rules[rule].unknown, r.rules[rule].measured, r.rules[rule].unavailable, r.rules[rule].clean], [2, 1, 0, 3, 0]);
    assert.equal(r.rules[rule].status, "unavailable");
  }
  assert.equal(r.measured, false);
  const none = viteCoverage({ runs: [] });
  assert.deepEqual([none.complete, none.rules[EXT].status], [false, "unavailable"]);
});

test("bad input exits 2 and names a field, never a value", () => {
  const bad = run([write("bad.json", { runs: [{ config: { rules: { [SPLIT]: "loud" } }, lint: [] }] })]);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /input\.runs\[0\]\.config\.rules/);
  assert.ok(!bad.stderr.includes("loud"));
  const twice = run([write("dup.json", { runs: [{ config: firstConfig, lint: [result("/x/vite.config.ts"), result("/y/vite.config.ts")] }] })]);
  assert.equal(twice.status, 2);
  assert.equal(run([]).status, 2);
  assert.equal(run([join(tmp("onrails-lean-vite-coverage-"), "absent.json")]).status, 2);
});
