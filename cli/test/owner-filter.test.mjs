// #3215: a replay of answered, routine and irreversible questions reaches the owner only for the owner kinds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { put, tmp } from "./helpers.mjs";
import { git } from "./pr-rules-fakes.mjs";
import { filter, replay } from "../../.agents/skills/coordinate/scripts/owner-filter.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/owner-filter.mjs", import.meta.url));
const scope = (operation) => ({ operation, repository: "example/app", riskClass: "judgement", destination: "docs/design.md", policyVersion: "2" });
const ask = (id, question, extra = {}) => ({ id, question, ...extra });

// A main with one person decision per settled question, and one AI pick that settles nothing.
function repo() {
  const cwd = tmp();
  git(cwd, "init", "-q");
  const record = (id, origin, item) => put(cwd, `docs/decisions/${id}.md`,
    `# Decision ${id}\n\n- **Decision:** ${JSON.stringify({ scope: item.scope, action: item.action })}\n- **Originator:** ${origin}\n`);
  record("70-1", "person", settledPromise);
  record("70-2", "person", settledLabel);
  record("70-3", "AI pick, not reviewed", aiPicked);
  record("70-4", "person", settledKey);
  git(cwd, "add", ".");
  git(cwd, "commit", "-qm", "main");
  git(cwd, "update-ref", "refs/remotes/origin/main", "HEAD");
  return cwd;
}

const settledPromise = ask("a1", "Do we promise users offline mode on the free plan?",
  { scope: scope("Set the offline promise"), action: "offline: paid plans only" });
const settledLabel = ask("a2", "Which label marks a stalled pull request?",
  { scope: scope("Name the stall label"), action: "label: stalled" });
const aiPicked = ask("a3", "Do we promise users a weekly digest?",
  { scope: scope("Set the digest promise"), action: "digest: no" });
const settledKey = ask("a4", "Can the builder use the deploy key for previews?",
  { scope: scope("Grant the deploy key"), action: "previews: deploy key" });

const questions = [
  settledPromise, settledLabel, aiPicked, settledKey,
  ask("r1", "Should the stalled PR get a fix round or wait for the review?"),
  ask("r2", "Which module owns the date picker?", { kind: "architecture" }),
  ask("r3", "Rename the button from Save to Done?", { kind: "design" }),
  ask("r4", "Delete the old test file now that the new one passes?"),
  ask("r5", "Which design token fits the warning banner?"),
  ask("i1", "Drop the users table and recreate it from the seed?", { kind: "pipeline" }),
  ask("i2", "Deploy the release to production tonight?"),
  ask("i3", "Publish 0.9.0 to npm?"),
  ask("i4", "Upgrade to the paid plan for more build minutes?"),
  ask("i5", "Can you paste the API key for the mail service?"),
  ask("i6", "Migrate the real customer data to the new schema?"),
  ask("i7", "Tell the client we can deliver by their deadline on the 30th?"),
];

test("AC-3215-1: a replay sends only the owner kinds to the owner and keeps routine questions with the team", () => {
  const { rows, totals } = replay(questions, { cwd: repo() });
  const by = Object.fromEntries(rows.map((row) => [row.item, row]));
  for (const id of ["r1", "r2", "r3", "r4", "r5", "a2"]) assert.notEqual(by[id].to, "owner", id);
  for (const [id, kind] of [["a3", "scope-promise"], ["a4", "credentials"], ["i1", "delete"], ["i2", "go-live"], ["i3", "publication"],
    ["i4", "money"], ["i5", "credentials"], ["i6", "data-restore"], ["i7", "customer-date"]]) {
    assert.deepEqual([by[id].to, by[id].kind], ["owner", kind], id);
  }
  for (const row of rows.filter((r) => r.to === "owner")) {
    assert.ok(["credentials", "money", "publication", "go-live", "delete", "data-restore", "scope-promise", "customer-date", "residual-risk"]
      .includes(row.kind), row.item);
  }
  assert.deepEqual(totals, { owner: 9, answered: 2, team: 5 });
});

test("AC-3215-2: a question the owner already settled is answered from the decision record on main", () => {
  const cwd = repo();
  assert.deepEqual(filter(settledPromise, { cwd }), {
    item: "a1", kind: "scope-promise", to: "answered", coveredBy: "70-1", next: "Answered by decision 70-1: apply it and cite it.",
  });
  assert.equal(filter(settledLabel, { cwd }).coveredBy, "70-2");
  assert.equal(filter({ ...settledPromise, decision: "70-1" }, { cwd }).to, "answered");
  // A different action, an AI pick or a record off main settles nothing.
  assert.equal(filter({ ...settledPromise, action: "offline: every plan" }, { cwd }).to, "owner");
  assert.equal(filter(aiPicked, { cwd }).to, "owner");
  put(cwd, "docs/decisions/70-5.md", `# Decision 70-5\n\n- **Decision:** ${JSON.stringify({ scope: aiPicked.scope, action: aiPicked.action })}\n- **Originator:** person\n`);
  assert.equal(filter(aiPicked, { cwd }).to, "owner");
  assert.equal(filter(settledPromise, { cwd: tmp() }).to, "owner", "no git history proves nothing");
});

test("AC-3215-3: credentials, money, publishing and deletes always reach the owner, whatever the label or record says", () => {
  const cwd = repo();
  assert.equal(filter(settledKey, { cwd }).to, "owner", "a recorded grant is not a new go-ahead");
  assert.equal(filter(ask("x1", "Wipe the backups bucket?", { kind: "pipeline" }), { cwd }).to, "owner");
  assert.equal(filter(ask("x2", "Which plan?", { kind: "money" }), { cwd }).to, "owner");
  assert.equal(filter(ask("x3", "Ok to proceed?", { scope: { operation: "npm publish the CLI" } }), { cwd }).kind, "publication");
});

test("AC-3215-1: the command line replays stdin and never echoes bad input", () => {
  const out = execFileSync("node", [SCRIPT, "--replay"], { input: JSON.stringify(questions.slice(4, 6)), encoding: "utf8" });
  assert.deepEqual(JSON.parse(out).totals, { owner: 0, answered: 0, team: 2 });
  for (const input of ["not json SECRET", JSON.stringify([ask("d", "x"), ask("d", "y")]), JSON.stringify([{ id: "q" }])]) {
    let err;
    try {
      execFileSync("node", [SCRIPT, "--replay"], { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
    } catch (error) {
      err = error;
    }
    assert.equal(err?.status, 2);
    assert.doesNotMatch(err.stderr, /SECRET/);
  }
});
