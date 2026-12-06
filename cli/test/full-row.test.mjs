// #1607: the merge guard treats a project as Full only when main's docs/stack.md says Full and main also has a decision
// row from the person that names Full automation (the CTO's decision D-2 on #1607). The guard reads main's commit, as
// the API names it, from git objects in the checkout its script sits in. doctor and update warn from the checkout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fakeGh, logger, makeKit, put, tmp, unixOnly } from "./helpers.mjs";
import { FULL_STACK, PERSON_ROW, guardCheckout, mainCommit, onMain, table } from "./full-row-fakes.mjs";
import { git } from "./insights-land-fakes.mjs";
import { fullRow, personOnly, replacedIds } from "../../.agents/skills/coordinate/scripts/full-row.mjs";
import { fullWithoutRow } from "../src/full-kit.mjs";
import { doctor } from "../src/doctor.mjs";
import { init } from "../src/init.mjs";
import { update } from "../src/update.mjs";

const HEAD = "a".repeat(40);
const P = "repos/acme/app";
const say = (body) => ({ body, user: { login: "owner" }, created_at: "2026-12-06T10:00:00Z", updated_at: "2026-12-06T10:00:00Z", editor: null, lastEditedAt: null });
const PASS = say(`Weakening review: pass @ ${HEAD}`);
const AGENT_FILE = [{ filename: "AGENTS.md", status: "modified" }];
const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const files = (more) => new Map(Object.entries({ "docs/stack.md": FULL_STACK, ...more }));
const counts = (more) => fullRow(files(more)).ok;
// Made-up file ids, built so the decision-cite check (decision-ids.test.mjs) doesn't read them as cites.
const id = (issue, n = 1) => `${issue}-${n}`;

/**
 * `agent-files.mjs gate` on pull request 7, from a checkout whose main commit holds `main` (path to text). `sha` names
 * another commit as main's, `api` adds or overrides the fake gh's answers.
 */
function gate({ main = { "docs/stack.md": FULL_STACK, "docs/decisions.md": PERSON_ROW }, comments = [PASS], labels = [], prFiles = AGENT_FILE, sha, api = {}, setup } = {}) {
  const guard = guardCheckout(tmp("onrails-guard-1607-"), main);
  setup?.(guard);
  const fake = fakeGh(tmp("onrails-gh-"), {
    ...onMain(P, sha ?? guard.sha),
    [`${P}/pulls/7`]: { head: { sha: HEAD }, base: { sha: "e".repeat(40), ref: "main" }, changed_files: prFiles.length },
    [`${P}/pulls/7/files`]: prFiles,
    [`${P}/issues/7/comments`]: comments,
    [`${P}/issues/7/labels`]: labels.map((name) => ({ name })),
    [`${P}/collaborators/owner/permission`]: { permission: "admin" },
    [`${P}/contents/docs/stack.md`]: { type: "file", encoding: "base64", path: "docs/stack.md", content: Buffer.from(main["docs/stack.md"] ?? FULL_STACK).toString("base64") },
    ...api,
  });
  const r = spawnSync(process.execPath, [guard.script, "gate", "7", "--repo", "acme/app", "--head", HEAD], { cwd: tmp("onrails-gate-1607-"), encoding: "utf8", env: fake.env });
  return { ...r, calls: fake.calls() };
}

const belowFull = (r, why) => {
  assert.equal(r.status, 1, `${why}: ${r.stdout}`);
  assert.match(r.stderr, /need the human-approved label \(docs\/stack\.md says Full, but .*so this is below Full until you add a decision row in your own words that names Full automation, with originator person, #1607\)/, why);
};

test("AC-1607-1: WHEN main's stack.md says Full and no person row names Full THEN the guard treats agent-file changes as below Full", unixOnly, () => {
  const aiRow = table([["1", "This repo runs on Full automation.", "AI pick, not reviewed"]]);
  for (const [why, main] of [
    ["no decisions at all", { "docs/stack.md": FULL_STACK }],
    ["an AI pick names Full", { "docs/stack.md": FULL_STACK, "docs/decisions.md": aiRow }],
    ["a person row names something else", { "docs/stack.md": FULL_STACK, "docs/decisions.md": table([["1", "Use Postgres.", "person"]]) }],
  ]) {
    belowFull(gate({ main }), why);
    // Below Full, the person's label passes, as on Recommended.
    assert.equal(gate({ main, comments: [], labels: ["human-approved"] }).status, 0, `${why}: the label passes`);
  }
});

test("AC-1607-2: WHEN a person row naming Full is on main and not replaced THEN the guard treats the project as Full", unixOnly, () => {
  const ok = gate();
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /the weakening review passed/);
  // On Full the label doesn't count: only the weakening review does.
  const label = gate({ comments: [], labels: ["human-approved"] });
  assert.equal(label.status, 1);
  assert.match(label.stderr, /\(Full automation: the label doesn't count\)/);
  // A decision file counts the same way as a table row.
  const file = `# Decision ${id(12)}\n\n- **Date:** 2026-12-06\n- **Decision:** Run on full automation.\n- **Originator:** person (the owner, in chat)\n- **Signed off:** PM s1\n`;
  assert.equal(gate({ main: { "docs/stack.md": FULL_STACK, [`docs/decisions/${id(12)}.md`]: file } }).status, 0, "a decision file");
});

test("AC-1607-3: WHEN the row is added by the same PR, or replaced, or only on another branch THEN it doesn't count", unixOnly, () => {
  const noRow = { "docs/stack.md": FULL_STACK };
  // The same PR adds the row: the guard never reads the PR's files for it.
  const same = gate({ main: noRow, prFiles: [...AGENT_FILE, { filename: "docs/decisions.md", status: "modified" }, { filename: "docs/decisions/7-1.md", status: "added" }],
    api: { [`${P}/contents/docs/decisions.md?ref=${HEAD}`]: { type: "file", encoding: "base64", path: "docs/decisions.md", content: Buffer.from(PERSON_ROW).toString("base64") } } });
  belowFull(same, "a row the PR adds");
  assert.doesNotMatch(same.calls, /contents\/docs\/decisions/);
  // Replaced, as a table row and as a file.
  const replacedRow = table([["1", "This repo runs on Full automation.", "person"], ["2", "Back to Recommended. Replaces decision 1.", "person"]]);
  belowFull(gate({ main: { ...noRow, "docs/decisions.md": replacedRow } }), "a replaced row");
  const fileRow = (id, text) => `# Decision ${id}\n\n- **Decision:** ${text}\n- **Originator:** person\n`;
  belowFull(gate({ main: { ...noRow, [`docs/decisions/${id(20)}.md`]: fileRow(id(20), "Full automation."), [`docs/decisions/${id(21)}.md`]: fileRow(id(21), `Replaces decision ${id(20)}: Recommended.`) } }), "a replaced file");
  // Only on another branch: the branch's commit holds the row, and main's commit, as the API names it, doesn't.
  belowFull(gate({ main: noRow, setup: (guard) => git(guard.script.replace(/\/\.agents\/.*$/, ""), "update-ref", "refs/heads/feat/7", mainCommit(guard.script.replace(/\/\.agents\/.*$/, ""))) }), "a row on another branch");
});

test("#1607: a mixed, AI-picked or default originator, or a row naming only another full, doesn't count", () => {
  for (const originator of ["AI pick, not reviewed", "default", "person / AI", "person/default", "AI pick, approved at review", "changed at review", "personal", "",
    // B's round-1 probes: a mixed originator worded without the listed words.
    "person and agent", "person + CTO", "person, CTO pick", "person; Claude", "person with organizer", "person — coordinator B",
    "person (the owner) and agent", "person (a) (b)", "person (the owner, AI pick)", "person (an (inner) note)", "person."]) {
    assert.equal(personOnly(originator), false, originator);
    assert.equal(counts({ "docs/decisions.md": table([["1", "Full automation.", originator]]) }), false, originator);
  }
  for (const originator of ["person", "Person (the owner, 2026-11-26)", "person · Signed off: PM s1", "person (https://github.com/acme/app/issues/3)", "person(#1232)",
    "person (the owner, 2026-11-26, in the coordinator session) · Signed off: CTO s1"]) {
    assert.equal(personOnly(originator), true, originator);
  }
  for (const decision of ["Run the full suite.", "Full stack app.", "Automation level: full", "fullautomation"]) {
    assert.equal(counts({ "docs/decisions.md": table([["1", decision, "person"]]) }), false, decision);
  }
  assert.equal(counts({ "docs/decisions.md": table([["1", "FULL AUTOMATION from day one", "person"]]) }), true, "any case");
  // Not Full on that commit's stack.md: nothing counts, whatever the rows say.
  assert.equal(fullRow(new Map([["docs/stack.md", "- **Level:** recommended\n"], ["docs/decisions.md", PERSON_ROW]])).ok, false);
});

test("#1607: a row with cells that don't line up, a file with two Decision lines, and ids a replace sentence names", () => {
  // An app's kickoff table has a "Chosen or default" column: the originator is the last cell either way.
  const kickoff = "| # | Date | Decision | Options considered | Why | Chosen or default | Originator |\n|---|---|---|---|---|---|---|\n| 1 | d | Full automation | a | b | chosen | person · Signed off: PM s1 |\n";
  assert.equal(counts({ "docs/decisions.md": kickoff }), true, "a kickoff row");
  assert.equal(counts({ "docs/decisions.md": kickoff.replace("| chosen |", "|") }), false, "a row short of a cell");
  assert.equal(counts({ "docs/decisions.md": table([["1", "Full automation \\| really", "person"]]) }), true, "an escaped pipe stays in its cell");
  const twice = "- **Decision:** Full automation.\n- **Decision:** Recommended.\n- **Originator:** person\n";
  assert.equal(counts({ "docs/decisions/3-1.md": twice }), false, "two Decision lines");
  assert.equal(counts({ "docs/decisions/sub/3-1.md": "- **Decision:** Full automation.\n- **Originator:** person\n" }), false, "a nested file isn't a decision");
  assert.deepEqual([...replacedIds(["Replaces decision 43. Row 50 stays.", `replaces decisions 7 and ${id(8, 2)}; not 9`, `Replaces decision ${id(12)}`])], ["43", "7", id(8, 2), id(12)]);
  assert.equal(replacedIds([`Replaces decision ${id(43)}`]).has("43"), false, `${id(43)} is another id`);
});

test("#1607: the kit's own rows 43 and 259-1 name Full and count, so this repo is unaffected", () => {
  assert.equal(counts({ "docs/decisions.md": read("docs/decisions.md") }), true, "row 43");
  assert.equal(counts({ "docs/decisions/259-1.md": read("docs/decisions/259-1.md") }), true, "decision 259-1");
});

test("#1607: a main commit this checkout lacks is fetched from origin first", unixOnly, () => {
  const remote = tmp("onrails-origin-1607-");
  git(remote, "init", "-q", "--bare", "-b", "main");
  const sha = mainCommit(remote);
  git(remote, "update-ref", "refs/heads/main", sha);
  const r = gate({ main: { "docs/stack.md": FULL_STACK }, sha, setup: (guard) => git(guard.script.replace(/\/\.agents\/.*$/, ""), "remote", "add", "origin", remote) });
  assert.equal(r.status, 0, r.stderr);
});

test("#1607: the guard fails closed when main's commit can't be read", unixOnly, () => {
  for (const [why, more] of [
    ["a commit that isn't there and can't be fetched", { sha: "f".repeat(40) }],
    ["not a commit id", { sha: "main; echo hi" }],
    ["no default branch in the API's answer", { api: { [P]: { owner: { login: "owner" } } } }],
    ["the branch can't be read", { api: { [`${P}/branches/main`]: { ghError: "gh: Server Error (HTTP 500)" } } }],
  ]) {
    belowFull(gate(more), why);
  }
});

test("#1607: doctor and update print the ⚠️ line on Full with no person row, and stay quiet with one or below Full", async () => {
  const project = (stack, decisions) => {
    const dir = tmp();
    init(dir, { log: logger() });
    put(dir, "docs/stack.md", stack);
    if (decisions) put(dir, "docs/decisions.md", decisions);
    return dir;
  };
  const LINE = /⚠️ Full automation needs your own decision row \(#1607\): docs\/stack\.md says Full, but no decision row from you names Full automation, so the merge guard treats agent-file changes as below Full and they need the human-approved label/;
  const doctorText = (dir) => {
    const log = logger();
    doctor(dir, { log });
    return log.text();
  };
  const missing = doctorText(project(FULL_STACK));
  assert.match(missing, LINE);
  assert.match(missing, /fix: Add a decision row in your own words that names Full automation, with originator person/);
  assert.doesNotMatch(doctorText(project(FULL_STACK, PERSON_ROW)), LINE);
  assert.doesNotMatch(doctorText(project("- **Level:** recommended\n")), LINE);
  assert.equal(fullWithoutRow(project(FULL_STACK, PERSON_ROW)), null);

  const updated = async (dir) => {
    const log = logger();
    await update(dir, { kitDir: makeKit("0.9.0", { "AGENTS.md": "x\n" }), dryRun: true, log });
    return log.text();
  };
  const warned = await updated(project(FULL_STACK));
  assert.match(warned, LINE);
  assert.match(warned, /\. Fix: Add a decision row in your own words that names Full automation, with originator person\./);
  assert.doesNotMatch(await updated(project(FULL_STACK, PERSON_ROW)), LINE);
});
