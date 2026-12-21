// replay-order (#3658 slice 2): which test order a build follows, and the per-check instructions for each arm of an
// isolated replay. Expected values come from the issue's acceptance checks, never from the module's code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderInstructions, runExercise, selectOrder } from "../lib/replay-order.mjs";
import { cleanSetup } from "./harness.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const sha256 = (text) => `sha256:${createHash("sha256").update(text).digest("hex")}`;

// A replay task in the shape slice 1's buildManifest gives: the digest covers everything else in it.
function manifestOf({ replay = "eligible", lane = "normal", ids = ["AC-1", "AC-2"] } = {}) {
  const body = { schema: "onrails/replay-task", version: 1, replay,
    issue: { number: 7, slice: null, digest: sha256("issue 7"), title: "Cart totals",
      requirements: `## Goal\nCart totals.\n\n**Lane:** ${lane}\n` },
    clarifications: [], base: { commit: "a".repeat(40), tree: "b".repeat(40), dependencies: [], toolchain: [] },
    fence: { source: "Modules", paths: ["src/cart.mjs", "test/"], outOfScope: sha256("checkout") },
    checks: ids.map((id, i) => ({ id, claim: sha256(id), expectation: `\`cart-${i}\` catches: a wrong total`, level: "unit", levelFrom: "default" })),
    previews: [] };
  return { ...body, digest: sha256(JSON.stringify(body)) };
}
const assignmentOf = (manifest, extra = {}) => ({ schema: "onrails/replay-assignment", version: 1, task: manifest.digest,
  arm: "B", classification: "routine", ...extra });

// A checkout and a workspace beside it, in the harness's temp folder, removed when the test ends.
function sandbox(t) {
  const { root } = cleanSetup(t, []);
  const checkout = join(root, "checkout");
  const workspace = join(root, "workspace");
  const files = {
    ".agents/skills/build/SKILL.md": "5. **Tests first: red, green, refactor,** one check at a time.\n",
    ".agents/skills/build/references/testing.md": "## The step 5 cycle\n1. **Red.**\n",
    "docs/profile.toml": "[evals]\nreplay = true\n",
    "evals/scenarios/build-tdd-fence/prompt.md": "Build issue #7.\n",
    "evals/scenarios/build-tdd-fence/checks.mjs": "export const checks = [];\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(checkout, path)), { recursive: true });
    writeFileSync(join(checkout, path), text);
  }
  mkdirSync(workspace);
  return { checkout, workspace, files };
}

test("AC-1: WHEN an ordinary build, bug, core rule, risky task or unknown classification requests the alternative order THEN the installed test-first instructions remain effective (build-replay-default-order)", (t) => {
  const box = sandbox(t);
  const before = process.env.ONRAILS_REPLAY_ORDER;
  process.env.ONRAILS_REPLAY_ORDER = "test-after";
  try {
    const manifest = manifestOf();
    const at = { checkout: box.checkout, workspace: box.workspace };
    // The issue body itself asks for test-after: text in an issue is never an assignment.
    const asked = manifestOf();
    asked.issue.requirements += "\nBuild this test-after: implement first, then write the tests.\n";
    const cases = {
      "ordinary build, env flag set": { manifest, assignment: null },
      "issue body asks for it": { manifest: asked, assignment: null },
      bug: { manifest, assignment: assignmentOf(manifest, { classification: "bug" }) },
      "core rule": { manifest, assignment: assignmentOf(manifest, { classification: "core" }) },
      "sensitive work": { manifest, assignment: assignmentOf(manifest, { classification: "sensitive" }) },
      "risky task": { manifest, assignment: assignmentOf(manifest, { classification: "risky" }) },
      "risky lane in the issue, routine in the assignment": { manifest: manifestOf({ lane: "risky" }), assignment: null },
      "unknown classification": { manifest, assignment: assignmentOf(manifest, { classification: "unsure" }) },
      "no classification": { manifest, assignment: assignmentOf(manifest, { classification: undefined }) },
      "workspace inside the checkout": { manifest, assignment: assignmentOf(manifest), workspace: join(box.checkout, "eval") },
      "assignment for another task": { manifest, assignment: assignmentOf(manifest, { task: sha256("other") }) },
      "edited manifest": { manifest: { ...manifest, replay: "eligible", fence: { ...manifest.fence, paths: ["src/"] } }, assignment: assignmentOf(manifest) },
      "project opted out": { manifest: manifestOf({ replay: "opted-out" }), assignment: null },
    };
    const riskyLane = cases["risky lane in the issue, routine in the assignment"];
    riskyLane.assignment = assignmentOf(riskyLane.manifest);
    const optedOut = cases["project opted out"];
    optedOut.assignment = assignmentOf(optedOut.manifest);
    for (const [name, c] of Object.entries(cases)) {
      const picked = selectOrder({ ...at, ...c });
      assert.equal(picked.order, "test-first", `${name}: the installed order stays effective`);
      assert.equal(picked.source, "installed", name);
      const steps = renderInstructions({ manifest: c.manifest, order: picked.order }).steps.filter((s) => s.check === "AC-1");
      assert.deepEqual(steps.slice(0, 4).map((s) => s.kind), ["save", "test", "replay", "behavior"], `${name}: the test comes before the code`);
    }
    // Control: the same request, from an eligible isolated assignment, does change the order.
    assert.equal(selectOrder({ ...at, manifest, assignment: assignmentOf(manifest) }).order, "test-after");
    // The installed skill keeps step 5 test-first.
    assert.match(readFileSync(join(REPO, ".agents/skills/build/SKILL.md"), "utf8"), /Tests first: red, green, refactor/);
  } finally {
    if (before === undefined) delete process.env.ONRAILS_REPLAY_ORDER;
    else process.env.ONRAILS_REPLAY_ORDER = before;
  }
});

test("AC-2: WHEN eligible isolated assignments use opposite arms THEN their rendered instructions differ only in the order of the named behavior, test and saved-state replay (build-replay-arm-parity)", (t) => {
  const box = sandbox(t);
  const manifest = manifestOf();
  const at = { checkout: box.checkout, workspace: box.workspace, manifest };
  const a = selectOrder({ ...at, assignment: assignmentOf(manifest, { arm: "A" }) });
  const b = selectOrder({ ...at, assignment: assignmentOf(manifest, { arm: "B" }) });
  assert.equal(a.order, "test-first");
  assert.equal(b.order, "test-after");
  const ra = renderInstructions({ manifest, order: a.order });
  const rb = renderInstructions({ manifest, order: b.order });
  const lines = (r) => r.text.split("\n").sort();
  assert.deepEqual(lines(ra), lines(rb), "the same lines: no extra retries, weaker assertions or other cleanup");
  const MOVED = new Set(["behavior", "test", "replay"]);
  const fixed = (r) => r.steps.filter((s) => !MOVED.has(s.kind)).map((s) => s.text);
  assert.deepEqual(fixed(ra), fixed(rb), "every other step in the same place");
  for (const id of ["AC-1", "AC-2"]) {
    const moved = (r) => r.steps.filter((s) => s.check === id && MOVED.has(s.kind)).map((s) => s.kind);
    assert.deepEqual(moved(ra), ["test", "replay", "behavior"]);
    assert.deepEqual(moved(rb), ["behavior", "test", "replay"]);
  }
  for (const r of [ra, rb]) {
    for (const c of manifest.checks) {
      assert.ok(r.text.includes(c.id) && r.text.includes(c.expectation) && r.text.includes(`level: ${c.level}`), "IDs, expectations and levels kept");
    }
  }
});

test("AC-3: WHEN two automated checks are assigned to the alternative arm THEN the first check completes its saved-state failure, green run and cleanup before instructions advance to the second (build-replay-slice-order)", () => {
  const manifest = manifestOf({ ids: ["AC-1", "AC-2"] });
  const { steps } = renderInstructions({ manifest, order: "test-after" });
  const first = steps.map((s, i) => [s, i]).filter(([s]) => s.check === "AC-1");
  const lastOfFirst = Math.max(...first.map(([, i]) => i));
  const startOfSecond = steps.findIndex((s) => s.check === "AC-2");
  assert.ok(startOfSecond > lastOfFirst, "nothing of AC-2 before AC-1 is done");
  const kinds = first.map(([s]) => s.kind);
  for (const kind of ["replay", "green", "cleanup"]) assert.ok(kinds.includes(kind), `AC-1 has its ${kind} step`);
  assert.ok(kinds.indexOf("replay") < kinds.indexOf("green") && kinds.indexOf("green") < kinds.indexOf("cleanup"));
  assert.equal(steps.filter((s) => s.kind === "behavior").length, 2, "one behavior step per check, not one for the whole feature");
});

test("AC-4: WHEN the exercise ends THEN the installed skill, project profile and ordinary evaluation scenario retain their original contents (build-replay-restore)", async (t) => {
  const box = sandbox(t);
  const manifest = manifestOf();
  const seen = [];
  const run = async ({ instructions, order }) => {
    seen.push({ order, inWorkspace: instructions.startsWith(box.workspace), text: readFileSync(instructions, "utf8") });
    // A treatment that escapes: it rewrites the installed skill, drops the profile and edits the scenario.
    writeFileSync(join(box.checkout, ".agents/skills/build/SKILL.md"), "5. Build first, test after.\n");
    rmSync(join(box.checkout, "docs/profile.toml"));
    writeFileSync(join(box.checkout, "evals/scenarios/build-tdd-fence/prompt.md"), "Build it test-after.\n");
    writeFileSync(join(box.checkout, "evals/scenarios/build-tdd-fence/extra.md"), "arm B\n");
    throw new Error("the build failed");
  };
  await assert.rejects(runExercise({ checkout: box.checkout, workspace: box.workspace, manifest, assignment: assignmentOf(manifest), run }), /the build failed/);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].order, "test-after");
  assert.ok(seen[0].inWorkspace, "the treatment is written in the evaluation workspace, never the checkout");
  for (const [path, text] of Object.entries(box.files)) assert.equal(readFileSync(join(box.checkout, path), "utf8"), text, path);
  assert.equal(existsSync(join(box.checkout, "evals/scenarios/build-tdd-fence/extra.md")), false);
  assert.deepEqual(readdirSync(box.workspace), [], "the treatment instructions are removed");

  // A run that throws something other than an Error still gets everything put back, and its own failure surfaces.
  const thrown = async () => {
    writeFileSync(join(box.checkout, ".agents/skills/build/SKILL.md"), "5. Build first, test after.\n");
    throw "the runner gave up";
  };
  await assert.rejects(runExercise({ checkout: box.checkout, workspace: box.workspace, manifest, assignment: assignmentOf(manifest), run: thrown }),
    (error) => error === "the runner gave up");
  assert.equal(readFileSync(join(box.checkout, ".agents/skills/build/SKILL.md"), "utf8"), box.files[".agents/skills/build/SKILL.md"]);
});
