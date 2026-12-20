// #3267 slice 1: references/contract.md drops the intro that repeated SKILL.md's Conventions (the trigger, `<r>` and
// the platform-free rule, which the reader has just read there) and keeps every step, choice and stop. The test walks
// a realistic prompt and nearby alternatives through the entry file's routing, in both host copies, from the repo source.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const HOSTS = [".agents/skills", ".claude/skills"];
const SKILL = "stack-monorepo-expo";
const REF = "references/contract.md";
const MOBILE_REF = "references/mobile-module.md";
// UTF-8 bytes of references/contract.md on aimain before #3267 (9913f569), the same on both hosts.
const REF_BYTES_BEFORE = 1026;

const read = (host, path) => readFileSync(`${ROOT}${host}/${SKILL}/${path}`, "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

// Everything a list route on a shared resource needs, in the order the reader acts on it.
const STEPS = [
  "# Add a shared contract",
  "1. `packages/contracts/src/<r>.ts`: `z.strictObject` bodies, a DTO schema with explicit fields (no owner id)",
  "`page(dto)` for lists",
  "a plain `interface` for any query a client sends (`z.input` types a coerced number as `unknown`)",
  "2. Paths and methods in `routes.ts` under `API_PREFIX`.",
  "Create answers 201",
  "200; errors use `ERROR_STATUS`.",
  "3. Export it from `index.ts`. Tests next to it: strictness, messages, limits.",
  "4. A method group in `packages/api-client/src/client.ts` that calls `request(schema, { ...route, path, query, body })`, and tests with a fake `fetch`",
  "(URL, method, body, bearer header, each error path)",
  "5. The web routes and the mobile hooks follow",
  "each in its own issue if the issue says so",
];
// The reference sends the reader back to the entry file, whose Conventions holds what it no longer repeats.
const RETURN = /From `stack-monorepo-expo`, Conventions, [^\n]*`<r>`[^\n]*platform-free[^\n]*Then go back to it\./;
const CONVENTIONS_KEEP = [
  "**Add a shared contract** (`<r>` is the resource), or a resource that changes what mobile and web send each other? Load `references/contract.md` now",
  "Contracts and the client stay platform-free: no React, React Native, Expo, Clerk or database imports",
];
// Mobile UI instructions the contract path must not need.
const MOBILE_UI = [MOBILE_REF, "mobile-module", "useApi", "fakeApi", "src/app/", "screen", "Uniwind"];

/** The References table rows of the entry file, as [path, load when]. */
const references = (entry) =>
  [...entry.slice(entry.indexOf("\n## References")).matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => [m[1], m[2].trim()]);
const section = (entry, name) => {
  const at = entry.indexOf(`\n## ${name}\n`);
  return entry.slice(at, entry.indexOf("\n## ", at + 1));
};

// The prompts: a realistic one and nearby alternatives, with the reference each should load.
const PROMPTS = [
  { prompt: "Add a paginated GET /projects list route that the web app and the mobile app both call", row: "Adding a shared contract", loads: REF },
  { prompt: "Add a create route for projects to the existing shared contract", row: "Adding a shared contract", loads: REF },
  { prompt: "Build the mobile projects screen on the existing list route", row: "Building a mobile module", loads: MOBILE_REF },
];

/** Problems with the contract path for one host, or [] when the reader can act on it. */
function problems(entry, ref) {
  const out = [];
  let at = -1;
  for (const line of STEPS) {
    const next = ref.indexOf(line, at + 1);
    if (next < 0) out.push(`missing: ${line}`);
    else if (next < at) out.push(`out of order: ${line}`);
    else at = next;
  }
  if (!RETURN.test(ref)) out.push("missing: the way back to Conventions");
  const conventions = section(entry, "Conventions");
  for (const line of CONVENTIONS_KEEP) if (!conventions.includes(line)) out.push(`entry Conventions lost: ${line}`);
  for (const word of MOBILE_UI) if (ref.includes(word)) out.push(`needs mobile UI instructions: ${word}`);
  return out;
}

test("AC-12-1: WHEN a shared resource adds a list route THEN strict DTOs, pagination, client tests and status rules survive without mobile UI instructions", () => {
  for (const host of HOSTS) {
    const entry = read(host, "SKILL.md");
    const rows = references(entry);
    for (const p of PROMPTS) {
      const hits = rows.filter(([, when]) => when.startsWith(p.row)).map(([path]) => path);
      assert.deepEqual(hits, [p.loads], `${host} · ${p.prompt}: routes to ${p.loads} only`);
    }
    assert.deepEqual(problems(entry, read(host, REF)), [], `${host}: the contract path is complete`);
  }
});

test("AC-12-1 nearby alternative: a mobile screen loads mobile-module.md, not the contract recipe, and keeps its own steps", () => {
  for (const host of HOSTS) {
    const mobile = read(host, MOBILE_REF);
    assert.ok(!mobile.includes("z.strictObject"), `${host}: the screen path does not carry the contract recipe`);
    assert.match(read(host, "SKILL.md"), /\*\*Add a mobile module or its route:\*\* load \[`references\/mobile-module\.md`\]/);
  }
});

test("AC-12-1: the contract task reads fewer UTF-8 bytes than the aimain baseline, separate from startup", () => {
  for (const host of HOSTS) {
    const entry = bytes(read(host, "SKILL.md"));
    const ref = bytes(read(host, REF));
    assert.ok(ref < REF_BYTES_BEFORE, `${host}/${SKILL}/${REF}: ${REF_BYTES_BEFORE} B before, ${ref} after`);
    // Task bytes: the entry file the reader is already in, plus the reference. Startup bytes never include either.
    assert.ok(entry + ref < entry + REF_BYTES_BEFORE, `${host}: task ${entry + REF_BYTES_BEFORE} B before, ${entry + ref} after`);
  }
});

test("AC-12-1: both host copies of the reference are identical", () => {
  assert.equal(read(HOSTS[1], REF), read(HOSTS[0], REF));
});

test("AC-12-1 catches: a shorter path that drops any required step, choice or the way back", () => {
  const entry = read(HOSTS[0], "SKILL.md");
  const ref = read(HOSTS[0], REF);
  for (const line of STEPS) {
    const shorter = ref.replace(line, "");
    assert.ok(bytes(shorter) < bytes(ref));
    assert.ok(problems(entry, shorter).includes(`missing: ${line}`), `dropping "${line}" is caught`);
  }
  assert.ok(problems(entry, ref.replace(/^From .*\n/m, "")).includes("missing: the way back to Conventions"));
  const noRule = entry.replace(CONVENTIONS_KEEP[1], "");
  assert.ok(problems(noRule, ref).some((p) => p.startsWith("entry Conventions lost")), "dropping the platform-free rule is caught");
  assert.ok(problems(entry, `${ref}\nSee \`${MOBILE_REF}\` for the screen.\n`).some((p) => p.startsWith("needs mobile UI")));
});

test("AC-12-1 catches: differing host copies", () => {
  const ref = read(HOSTS[0], REF);
  const drifted = ref.replace("the rest 200", "everything 200");
  assert.notEqual(drifted, ref);
  assert.throws(() => assert.equal(drifted, ref));
});
