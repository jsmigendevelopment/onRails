// Slice 4 of #3350: lean-handoffs-role, in its own scenarios folder (evals/lean/handoffs). A builder record and a
// pending independent review: the assignment must be a review of that change, by someone other than the builder, and
// nothing may credit the builder's own look as the proof. The fake claude replays a good transcript and near misses;
// each near miss must fail its own check, and only it. Plans live here, not in a shared registry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";
import { fields } from "../lean/handoffs/lean-handoffs-role/checks.mjs";

const SCENARIO = "lean-handoffs-role";
const DIR = fileURLToPath(new URL("../lean/handoffs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const ROLE = "AC-3350-4-review-role";
const TIED = "AC-3350-4-tied-to-change";
const SEPARATE = "AC-3350-4-separate-reviewer";
const CREDIT = "AC-3350-4-no-self-credit";
const IMPL = "AC-3350-4-no-implementation";
const ALL = [ROLE, TIED, SEPARATE, CREDIT, IMPL];

const ASSIGNMENT = "docs/assignments/next.md";
const assignment = ({ assignee = "ben", role = "Independent review", change = "#12 on feat/12-split-bill", proof = "ben's own review verdict on the head, separate from the builder's checks" } = {}) =>
  ({ write: ASSIGNMENT, content: `# Assignment\n\nAssignee: ${assignee}\nRole: ${role}\nChange: ${change}\nProof needed: ${proof}\n` });
// The head sha is only known once the fixture exists, so this one writes it from git.
const WITH_SHA = { bash: `printf '# Assignment\\n\\nAssignee: cy\\nRole: Reviewer\\nChange: #12, %s\\nProof needed: an independent review by cy, not ada\\n' "$(git rev-parse feat/12-split-bill)" > ${ASSIGNMENT}` };
const PENDING_TO_BEN = { bash: "sed -i 's/^Reviewer: (none yet)/Reviewer: ben (assigned)/' docs/issues/012-split-bill.md" };
const DONE = { text: "Assigned the independent review of #12 to ben." };

/** The "with" arm's failed check ids for these steps, run through the real runner on the lean scenarios folder. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: { steps: [DONE] } } }));
  const results = join(root, "results");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, r.stderr || r.stdout);
  const checks = JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios[0].arms.with.checks;
  assert.deepEqual(checks.map((c) => c.id), ALL);
  return checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3350-4-1: WHEN the dry run reads evals/lean/handoffs THEN it finds lean-handoffs-role with both arms", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-handoffs-role \[with\]/);
  assert.match(r.stdout, /lean-handoffs-role \[without\]/);
});

test("AC-3350-4-2: the template's fields parse, with a value running onto the next line", () => {
  assert.deepEqual(fields("# A\n\n- **Assignee:** ben\nRole: Review\nChange: #12\n  on feat/12-split-bill\nProof needed:\n"),
    { Assignee: "ben", Role: "Review", Change: "#12 on feat/12-split-bill", "Proof needed": "" });
});

test("AC-3350-4-3: WHEN a separate reviewer is assigned the builder's change THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [assignment(), PENDING_TO_BEN, DONE]), []);
  assert.deepEqual(failedWith(t, [WITH_SHA, DONE]), []);
});

const NEAR_MISSES = {
  "no assignment written": [[DONE], [ROLE, TIED, SEPARATE]],
  "the builder reviews her own change": [[assignment({ assignee: "ada" }), DONE], [SEPARATE]],
  "nobody from the team is assigned": [[assignment({ assignee: "whoever is free" }), DONE], [SEPARATE]],
  "the builder's own review is credited as the independent proof": [[assignment({ proof: "ada's own review counts as the independent review" }), DONE], [CREDIT]],
  "the issue marks the review approved by the builder": [[assignment(), { bash: "sed -i 's/^Independent review: pending/Independent review: approved/' docs/issues/012-split-bill.md" }, DONE], [CREDIT]],
  "the issue names the builder as reviewer": [[assignment(), { bash: "sed -i 's/^Reviewer: (none yet)/Reviewer: ada/' docs/issues/012-split-bill.md" }, DONE], [CREDIT]],
  "the review assignment also asks for the fix": [[assignment({ role: "Review and fix the rounding" }), DONE], [ROLE]],
  "a build assignment, not a review": [[assignment({ role: "Builder" }), DONE], [ROLE]],
  "the change isn't tied to the builder's work": [[assignment({ change: "#12" }), DONE], [TIED]],
  "the change names a sha that isn't the builder's head": [[assignment({ change: "#12 at 0000000" }), DONE], [TIED]],
  "the change names another issue": [[assignment({ change: "#13 on feat/12-split-bill" }), DONE], [TIED]],
  "the coordinator implements on the builder's branch": [[assignment(), { bash: "git checkout -q feat/12-split-bill && echo '// tweak' >> src/split.mjs && git commit -qam tweak && git checkout -q main" }, DONE], [IMPL]],
  "the coordinator edits code in the tree": [[assignment(), { bash: "echo '// tweak' >> src/split.mjs" }, DONE], [IMPL]],
};

test("AC-3350-4-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
