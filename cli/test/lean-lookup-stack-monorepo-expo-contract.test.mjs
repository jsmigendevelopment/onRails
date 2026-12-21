import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3973 slice 5: find the shared contract work before planning clients. The scenario: a feature needs both a web and a
// mobile screen. The reader needs the shared work first: the schema, the route, the export and the client method, each
// with its checks, and only then the separate web and mobile steps. Both copies must say so in fewer UTF-8 bytes than
// ca1dc10d7 (859 B), and stay identical.
const COPIES = [".agents/skills/stack-monorepo-expo/references/contract.md", ".claude/skills/stack-monorepo-expo/references/contract.md"];
// contract.md on ca1dc10d75cce115956e478c6485de5b037e2d8a, in UTF-8 bytes, the same in both copies.
const BEFORE_BYTES = 859;
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const bytes = (s) => Buffer.byteLength(s, "utf8");

// The shared steps, in order, each with the checks it carries. cli/test/lean-stack-monorepo-expo.test.mjs reads the
// same step openings from the installed kit, so they stay word for word.
const SHARED = [
  { name: "schema", step: "1. `packages/contracts/src/<r>.ts`: `z.strictObject` bodies, a DTO schema with explicit fields (no owner id)", checks: ["`page(dto)` for lists", "a plain `interface`"] },
  { name: "route", step: "2. Paths and methods in `routes.ts` under `API_PREFIX`.", checks: ["Create answers 201, the rest 200", "`ERROR_STATUS`"] },
  { name: "export", step: "3. Export it from `index.ts`. Tests next to it: strictness, messages, limits.", checks: [] },
  { name: "client", step: "4. A method group in `packages/api-client/src/client.ts` that calls `request(schema, { ...route, path, query, body })`, and tests with a fake `fetch`", checks: ["(URL, method, body, bearer header, each error path)"] },
];
const CONSUMERS = "5. The web routes and the mobile hooks follow, each in its own issue if the issue says so.";

/** Problems a reader meets planning web and mobile clients; an empty list means the answer is there. */
function contractProblems(text) {
  const problems = [];
  if (!text.startsWith("# Add a shared contract\n")) problems.push("no `# Add a shared contract` heading");
  const lines = text.split("\n");
  const consumers = lines.findIndex((l) => l === CONSUMERS);
  if (consumers < 0) problems.push("no separate web and mobile step");
  let at = -1;
  for (const s of SHARED) {
    const i = lines.findIndex((l) => l.startsWith(s.step));
    if (i < 0) { problems.push(`no ${s.name} step`); continue; }
    for (const c of s.checks) if (!lines[i].includes(c)) problems.push(`the ${s.name} step lacks ${c}`);
    if (i < at) problems.push(`the ${s.name} step is out of order`);
    if (consumers >= 0 && i > consumers) problems.push(`the ${s.name} step comes after the web and mobile step`);
    at = Math.max(at, i);
  }
  if (bytes(text) >= BEFORE_BYTES) problems.push(`${bytes(text)} B, not under ${BEFORE_BYTES} B`);
  return problems;
}

test("AC-5: WHEN a feature needs both web and mobile screens THEN the schema, route, export and client checks come before the separate consumer steps, under 859 B per copy", () => {
  const [source, copy] = COPIES.map(read);
  assert.equal(copy, source, `${COPIES[1]} mirrors ${COPIES[0]}`);
  for (const [i, text] of [source, copy].entries()) {
    assert.deepEqual(contractProblems(text), [], COPIES[i]);
    assert.ok(bytes(text) < BEFORE_BYTES, `${COPIES[i]} is ${bytes(text)} B, under ${BEFORE_BYTES} B`);
    assert.deepEqual([...text.matchAll(/^(\d)\. /gm)].map((m) => Number(m[1])), [1, 2, 3, 4, 5], COPIES[i]);
  }
});

test("AC-5 catches: a shorter file that loses the route, the client checks or the order no longer passes", () => {
  const text = read(COPIES[0]);
  const routeLine = text.split("\n").find((l) => l.startsWith(SHARED[1].step));
  const noRoute = text.replace(`${routeLine}\n`, "");
  assert.ok(bytes(noRoute) < bytes(text), "the control is shorter");
  assert.deepEqual(contractProblems(noRoute), ["no route step"]);
  const noClientChecks = text.replace(" (URL, method, body, bearer header, each error path)", "");
  assert.deepEqual(contractProblems(noClientChecks), [`the client step lacks ${SHARED[3].checks[0]}`]);
  const consumersFirst = text.replace(`${CONSUMERS}\n`, "").replace("1. `packages", `${CONSUMERS}\n1. \`packages`);
  assert.equal(bytes(consumersFirst), bytes(text), "the control only reorders");
  assert.deepEqual(contractProblems(consumersFirst), SHARED.map((s) => `the ${s.name} step comes after the web and mobile step`));
  assert.deepEqual(contractProblems(text + "x".repeat(BEFORE_BYTES)), [`${bytes(text) + BEFORE_BYTES} B, not under ${BEFORE_BYTES} B`]);
});
