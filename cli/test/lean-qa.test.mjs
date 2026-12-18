// #2586: qa keeps its common rules, critical reporting and mode choice in SKILL.md, and loads the before-merge
// walkthrough (with the QA result instructions) from references/pre-merge.md only on a before-merge run.
// #2739 slice 4: the smoke flow, its record and the ready-to-try report load from references/smoke.md only on a smoke run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(REPO, "cli/test/fixtures/lean-qa/modes.json"), "utf8"));
const read = (path) => readFileSync(join(REPO, path), "utf8");

/** The References table rows of an entry file: [path, load-when text]. */
function references(entry) {
  const section = entry.split("\n## References\n")[1] ?? "";
  return [...section.matchAll(/^\| `([^`]+)` \| (.+) \|$/gm)].map((m) => [m[1], m[2]]);
}

/** The files a run in `mode` loads: rows whose load-when text names that mode's run and doesn't rule it out. */
function loads(entry, mode) {
  const words = (text) => text.toLowerCase().replace(/-/g, " ");
  return references(entry)
    .filter(([, when]) => words(when).includes(`${mode} run`) && !words(when).includes(`never for a ${mode} run`))
    .map(([path]) => path);
}

test("AC-2586-1: WHEN a smoke run and a pre-merge run select their modes THEN only the pre-merge run loads the full acceptance walkthrough including QA result instructions", () => {
  const master = FIXTURE.mirrors[0];
  const entry = read(`${master}/SKILL.md`);
  for (const mirror of FIXTURE.mirrors) {
    const copy = read(`${mirror}/SKILL.md`);
    assert.equal(copy, entry, `${mirror}/SKILL.md matches its master`);
    for (const { mode, brief, loads: expected } of FIXTURE.cases) {
      assert.ok(brief.toLowerCase().replace(/-/g, " ").includes(mode), `the ${mode} brief names its mode`);
      assert.match(copy, new RegExp(`^\\*\\*${mode.replace(/^./, (c) => c.toUpperCase())}\\*\\* \\(`, "m"), `${mirror}: the Modes section names ${mode}`);
      assert.deepEqual(loads(copy, mode), expected, `${mirror}: a ${mode} run loads ${expected.join(", ") || "nothing more"}`);
      for (const path of expected) {
        const dest = join(REPO, mirror, path);
        assert.ok(existsSync(dest), `${mirror}/${path} exists`);
        assert.equal(readFileSync(dest, "utf8"), read(`${master}/${path}`), `${mirror}/${path} matches its master`);
      }
    }
  }
  const walkthrough = read(`${master}/references/pre-merge.md`);
  for (const phrase of FIXTURE.walkthrough) {
    assert.ok(walkthrough.includes(phrase), `pre-merge.md holds "${phrase}"`);
    assert.ok(!entry.includes(phrase), `no eager copy of "${phrase}" is left in SKILL.md`);
  }
  assert.match(entry, /\*\*Another user's data was readable or deletable\?\*\* That's a critical security finding: a 🛑 blocker through the `ask` skill/, "critical reporting stays inline");
  const after = Buffer.byteLength(entry, "utf8");
  assert.ok(after < FIXTURE.entryBytesBefore, `SKILL.md is ${after} bytes, down from ${FIXTURE.entryBytesBefore}`);
});

test("AC-12181924-1: WHEN QA is asked to smoke the merged change on the test environment THEN the installed skill points to the smoke flow, evidence and ready-to-try report steps", () => {
  const smoke = FIXTURE.cases.find((c) => c.mode === "smoke");
  for (const mirror of FIXTURE.mirrors) {
    const [path] = loads(read(`${mirror}/SKILL.md`), "smoke");
    assert.equal(path, "references/smoke.md", `${mirror}: a smoke run loads the smoke reference`);
    const dest = join(REPO, mirror, path);
    assert.ok(existsSync(dest), `${mirror}/${path} exists, so the link isn't broken`);
    const flow = readFileSync(dest, "utf8");
    assert.ok(smoke.brief.toLowerCase().includes("test environment"), "the brief smokes the test environment");
    const at = FIXTURE.smokeSteps.map((step, i) => {
      assert.ok(flow.includes(`${i + 1}. ${step}`), `${mirror}/${path} keeps step ${i + 1}: "${step}"`);
      return flow.indexOf(step);
    });
    assert.deepEqual(at, [...at].sort((a, b) => a - b), `${mirror}/${path} keeps the steps in order`);
    for (const phrase of FIXTURE.smokeDetail) assert.ok(flow.includes(phrase), `${mirror}/${path} holds "${phrase}"`);
  }
});

test("AC-12181924-2: WHEN the agent handles an acceptance walkthrough before merge THEN the default read omits the smoke detail and keeps mode selection, the test-only boundary and the run evidence", () => {
  for (const mirror of FIXTURE.mirrors) {
    const entry = read(`${mirror}/SKILL.md`);
    assert.deepEqual(loads(entry, "before merge"), ["references/pre-merge.md"], `${mirror}: a before-merge run never loads smoke.md`);
    for (const rule of FIXTURE.retained) assert.ok(entry.includes(rule), `${mirror}/SKILL.md keeps "${rule}"`);
    for (const phrase of FIXTURE.smokeDetail) assert.ok(!entry.includes(phrase), `${mirror}/SKILL.md has no eager copy of "${phrase}"`);
    assert.ok(!read(`${mirror}/references/pre-merge.md`).includes("uvx showboat verify"), `${mirror}: the before-merge walkthrough carries no smoke detail`);
  }
  const after = Buffer.byteLength(read(`${FIXTURE.mirrors[0]}/SKILL.md`), "utf8");
  assert.ok(after < FIXTURE.smokeBytesBefore, `SKILL.md is ${after} bytes, down from ${FIXTURE.smokeBytesBefore}`);
});

test("#2586: the References table points every row at a file that exists, so a missing destination fails", () => {
  for (const mirror of FIXTURE.mirrors) {
    const rows = references(read(`${mirror}/SKILL.md`));
    assert.ok(rows.length > 0, `${mirror} has a References table`);
    for (const [path] of rows) assert.ok(existsSync(join(REPO, mirror, path)), `${mirror}/${path} exists`);
  }
  assert.deepEqual(loads("\n## References\n\n| `references/gone.md` | A smoke run. |\n", "smoke"), ["references/gone.md"], "the fixture loader reads a row");
  assert.ok(!existsSync(join(REPO, FIXTURE.mirrors[0], "references/gone.md")), "and a row to a missing file would fail the check above");
});
