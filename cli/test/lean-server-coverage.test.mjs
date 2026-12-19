// Tests for scripts/lean/server-coverage.mjs (#3058 slice 3): which server function checks ran on changed files.
// Synthetic input only: print-config and lint JSON shaped like ESLint's own output.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { serverCoverage } from "../../scripts/lean/server-coverage.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/server-coverage.mjs", import.meta.url));
const FN = "local/server-fn-validator-pass-through";
const API = "local/api-route-any";
const FN_FILE = "src/modules/notes/server/notes.functions.ts";
const API_FILE = "src/routes/api/v1/notes.ts";

// The pack's eslint.config.js enables the validator rule on all of src/ and api-route-any on src/routes/api/v1/ only.
const fnConfig = { rules: { [FN]: [2], "no-console": [1] } };
const apiConfig = { rules: { [FN]: ["error"], [API]: [2] } };
const result = (filePath, messages = []) => ({ filePath, messages, errorCount: messages.length, warningCount: 0 });
const finding = (ruleId) => ({ ruleId, severity: 2, message: "synthetic", line: 1, column: 1 });

/** AC-1913083-1 example: one server function file, clean, and one API route with one api-route-any finding. */
const EXAMPLE = {
  files: [
    { path: FN_FILE, config: fnConfig },
    { path: API_FILE, config: apiConfig },
  ],
  lint: [result(`/app/${FN_FILE}`), result(`/app/${API_FILE}`, [finding(API)])],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

function write(name, input) {
  const dir = tmp("onrails-lean-server-coverage-");
  put(dir, name, JSON.stringify(input));
  return join(dir, name);
}

test("AC-1913083-1: counts eligible files and files with findings per rule, one API route finding and one clean function", () => {
  const r = serverCoverage(EXAMPLE);
  assert.deepEqual(r.rules[FN], {
    eligible: 2, disabled: 0, unknown: 0, measured: 2, withFindings: 0, clean: 2, findings: 0, unavailable: 0, status: "measured",
  });
  assert.deepEqual(r.rules[API], {
    eligible: 1, disabled: 1, unknown: 0, measured: 1, withFindings: 1, clean: 0, findings: 1, unavailable: 0, status: "measured",
  });
  assert.equal(r.complete, true);

  const text = run(write("example.json", EXAMPLE));
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "server check coverage: 2 changed files supplied",
    `  ${FN}: measured`,
    "    eligible 2 (measured 2, unavailable 0), disabled 0, config unknown 0",
    "    with findings 0 (0 findings), clean 2",
    `  ${API}: measured`,
    "    eligible 1 (measured 1, unavailable 0), disabled 1, config unknown 0",
    "    with findings 1 (1 findings), clean 0",
    "  complete: every changed file has its config and lint result",
    "",
  ].join("\n"));
  assert.ok(!text.stdout.includes("notes"), "counts only, no paths");
});

test("AC-1913083-1: two findings on one file count one affected file; a disabled file is never clean", () => {
  const input = structuredClone(EXAMPLE);
  input.lint[1].messages.push(finding(API));
  const r = serverCoverage(input);
  assert.equal(r.rules[API].withFindings, 1);
  assert.equal(r.rules[API].findings, 2);
  assert.equal(r.rules[API].clean, 0);
  assert.equal(r.rules[API].disabled, 1);
});

test("AC-1913083-2: no lint results means every enabled file is unavailable and nothing is credited as clean", () => {
  const input = { files: EXAMPLE.files };
  const r = serverCoverage(input);
  for (const rule of [FN, API]) {
    assert.equal(r.rules[rule].measured, 0);
    assert.equal(r.rules[rule].clean, 0);
    assert.equal(r.rules[rule].status, "unavailable");
  }
  assert.equal(r.rules[FN].unavailable, 2);
  assert.equal(r.rules[API].unavailable, 1);
  assert.deepEqual(r.missing, { config: 0, lint: 2, parse: 0 });
  assert.equal(r.measured, false);
  assert.equal(r.complete, false);

  const text = run("--json", write("no-lint.json", input));
  assert.equal(text.status, 1, text.stderr);
  assert.equal(JSON.parse(text.stdout).rules[API].status, "unavailable");
});

test("AC-1913083-2: a missing config, a missing lint result and a parse failure stay out of the denominator", () => {
  const input = {
    files: [
      { path: FN_FILE, config: fnConfig },
      { path: API_FILE, config: apiConfig },
      { path: "src/server/other.functions.ts" },
      { path: "src/server/broken.functions.ts", config: fnConfig },
    ],
    lint: [
      result(`/app/${FN_FILE}`),
      result(`/app/${API_FILE}`, [finding(API)]),
      result("/app/src/server/broken.functions.ts", [{ ruleId: null, fatal: true, severity: 2, message: "Parsing error" }]),
    ],
  };
  const r = serverCoverage(input);
  assert.deepEqual(r.missing, { config: 1, lint: 0, parse: 1 });
  assert.deepEqual(
    [r.rules[FN].eligible, r.rules[FN].measured, r.rules[FN].unavailable, r.rules[FN].unknown, r.rules[FN].clean],
    [3, 2, 2, 1, 2],
  );
  assert.deepEqual([r.rules[API].measured, r.rules[API].unavailable, r.rules[API].withFindings], [1, 1, 1]);
  assert.equal(r.complete, false);

  const partial = { files: EXAMPLE.files, lint: [EXAMPLE.lint[0]] }; // no result for the API route
  const p = serverCoverage(partial);
  assert.deepEqual([p.rules[API].measured, p.rules[API].unavailable, p.rules[API].status], [0, 1, "unavailable"]);
  assert.equal(p.rules[FN].clean, 1);
});

test("bad input exits 2 and names a field, never a value", () => {
  const bad = run(write("bad.json", { files: [{ path: API_FILE, config: { rules: { [API]: "loud" } } }], lint: [] }));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /input\.files\[0\]\.config\.rules/);
  assert.ok(!bad.stderr.includes("loud"));
  const ambiguous = run(write("dup.json", { files: [{ path: "a.ts", config: fnConfig }], lint: [result("/x/a.ts"), result("/y/a.ts")] }));
  assert.equal(ambiguous.status, 2);
  assert.equal(run().status, 2);
  assert.equal(run(join(tmp("onrails-lean-server-coverage-"), "absent.json")).status, 2);
});
