// Tests for scripts/lean/query-coverage.mjs (#3058 slice 4): query option checks apart from route loader checks.
// Synthetic input only: print-config and lint JSON shaped like ESLint's own output.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { queryCoverage } from "../../scripts/lean/query-coverage.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/query-coverage.mjs", import.meta.url));
const QUERY = "local/query-options-only";
const LOADER = "local/retired-query-loads";
const QUERY_FILE = "src/modules/notes/hooks/notes-queries.ts";
const ROUTE_FILE = "src/routes/notes/$noteId.tsx";

// The pack's eslint.config.js enables query-options-only on *-queries.ts files and retired-query-loads on src/routes/**.
const queryConfig = { rules: { [QUERY]: [2], "no-console": [1] } };
const routeConfig = { rules: { [LOADER]: ["error"], "local/params-need-parse": [2] } };
const result = (filePath, messages = []) => ({ filePath, messages, errorCount: messages.length, warningCount: 0 });
const finding = (ruleId) => ({ ruleId, severity: 2, message: "synthetic", line: 1, column: 1 });

/** AC-1913084-1 example: a clean query file and one route with two retired-query-loads findings. */
const EXAMPLE = {
  files: [
    { path: QUERY_FILE, config: queryConfig },
    { path: ROUTE_FILE, config: routeConfig },
  ],
  lint: [result(`/app/${QUERY_FILE}`), result(`/app/${ROUTE_FILE}`, [finding(LOADER), finding(LOADER)])],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

function write(name, input) {
  const dir = tmp("onrails-lean-query-coverage-");
  put(dir, name, JSON.stringify(input));
  return join(dir, name);
}

test("AC-1913084-1: one covered file per rule, one affected route with two findings, disabled files never clean", () => {
  const r = queryCoverage(EXAMPLE);
  assert.deepEqual(r.rules[QUERY], {
    check: "query option", covered: 1, disabled: 1, unknown: 0, measured: 1, affected: 0, clean: 1, findings: 0, unavailable: 0,
    status: "measured",
  });
  assert.deepEqual(r.rules[LOADER], {
    check: "route loader", covered: 1, disabled: 1, unknown: 0, measured: 1, affected: 1, clean: 0, findings: 2, unavailable: 0,
    status: "measured",
  });
  assert.equal(r.complete, true);

  const text = run(write("example.json", EXAMPLE));
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "query check coverage: 2 changed files supplied",
    `  query option check ${QUERY}: measured`,
    "    covered 1 (measured 1, unavailable 0), disabled 1, config unknown 0",
    "    affected files 0 (0 findings), clean 1",
    `  route loader check ${LOADER}: measured`,
    "    covered 1 (measured 1, unavailable 0), disabled 1, config unknown 0",
    "    affected routes 1 (2 findings), clean 0",
    "  complete: every changed file has its config and lint result",
    "",
  ].join("\n"));
  assert.ok(!text.stdout.includes("notes"), "counts only, no paths");
});

test("AC-1913084-1: a finding for a rule the file does not enable is not credited to that rule", () => {
  const input = structuredClone(EXAMPLE);
  input.lint[0].messages.push(finding(LOADER)); // query file: loader rule disabled there
  const r = queryCoverage(input);
  assert.deepEqual([r.rules[LOADER].covered, r.rules[LOADER].affected, r.rules[LOADER].findings], [1, 1, 2]);
  assert.equal(r.rules[QUERY].clean, 1);
});

test("AC-1913084-2: no lint results means every covered file is unavailable and nothing is credited as clean", () => {
  const input = { files: EXAMPLE.files };
  const r = queryCoverage(input);
  for (const rule of [QUERY, LOADER]) {
    assert.deepEqual([r.rules[rule].covered, r.rules[rule].measured, r.rules[rule].unavailable, r.rules[rule].clean], [1, 0, 1, 0]);
    assert.equal(r.rules[rule].status, "unavailable");
  }
  assert.deepEqual(r.missing, { config: 0, lint: 2, parse: 0 });
  assert.equal(r.measured, false);
  assert.equal(r.complete, false);

  const text = run("--json", write("no-lint.json", input));
  assert.equal(text.status, 1, text.stderr);
  assert.equal(JSON.parse(text.stdout).rules[LOADER].status, "unavailable");
});

test("AC-1913084-2: a missing config, a missing lint result and a parse failure stay out of the denominator", () => {
  const input = {
    files: [
      { path: QUERY_FILE, config: queryConfig },
      { path: ROUTE_FILE, config: routeConfig },
      { path: "src/routes/other.tsx" },
      { path: "src/routes/broken.tsx", config: routeConfig },
    ],
    lint: [
      result(`/app/${QUERY_FILE}`),
      result(`/app/${ROUTE_FILE}`, [finding(LOADER), finding(LOADER)]),
      result("/app/src/routes/broken.tsx", [{ ruleId: null, fatal: true, severity: 2, message: "Parsing error" }]),
    ],
  };
  const r = queryCoverage(input);
  assert.deepEqual(r.missing, { config: 1, lint: 0, parse: 1 });
  assert.deepEqual(
    [r.rules[LOADER].covered, r.rules[LOADER].measured, r.rules[LOADER].unavailable, r.rules[LOADER].unknown, r.rules[LOADER].affected],
    [2, 1, 2, 1, 1],
  );
  assert.deepEqual([r.rules[QUERY].measured, r.rules[QUERY].clean, r.rules[QUERY].disabled], [1, 1, 2]);
  assert.equal(r.complete, false);

  const partial = { files: EXAMPLE.files, lint: [EXAMPLE.lint[1]] }; // no result for the query file
  const p = queryCoverage(partial);
  assert.deepEqual([p.rules[QUERY].measured, p.rules[QUERY].unavailable, p.rules[QUERY].status], [0, 1, "unavailable"]);
  assert.equal(p.rules[LOADER].affected, 1);
});

test("bad input exits 2 and names a field, never a value", () => {
  const bad = run(write("bad.json", { files: [{ path: ROUTE_FILE, config: { rules: { [LOADER]: "loud" } } }], lint: [] }));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /input\.files\[0\]\.config\.rules/);
  assert.ok(!bad.stderr.includes("loud"));
  const ambiguous = run(write("dup.json", { files: [{ path: "a.ts", config: queryConfig }], lint: [result("/x/a.ts"), result("/y/a.ts")] }));
  assert.equal(ambiguous.status, 2);
  assert.equal(run().status, 2);
  assert.equal(run(join(tmp("onrails-lean-query-coverage-"), "absent.json")).status, 2);
});
