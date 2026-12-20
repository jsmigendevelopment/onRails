// #2080: every `auto` check names its proof. The readiness check warns (exit 0) on a missing `Proof —` line, a skipped
// number or a result that only says existing tests pass, and fails on a repeated ID.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const script = join(root, ".agents/skills/issues/scripts/check-issue-readiness.mjs");
// #2318: every body names a caller that keeps working, and every `auto` check names the wrong build it catches.
const scope = "\n**Keeps working:** the list page for a signed-in owner.\n\n## Out of scope\n\n- Editing items.\n";

// Runs the check on a body file and returns its exit code and both streams.
function check(body) {
  const file = join(tmp("onrails-proof-"), "body.md");
  spawnSync("node", ["-e", "require('fs').writeFileSync(process.argv[1], process.argv[2])", file, body], { env: safeEnv() });
  const result = spawnSync(process.execPath, [script, file], { encoding: "utf8", env: safeEnv({}, {}), timeout: 5000 });
  assert.ifError(result.error);
  return { status: result.status, out: String(result.stdout), err: String(result.stderr) };
}

const proof = "\n  Proof — a route test; catches: a build that skips the check returns 200.";
const ac = (n, then = "it shows their items", withProof = true) =>
  `- [ ] \`auto\` AC-9-${n}: WHEN a visitor opens the list${withProof ? "" : " (catches: a build that shows every item)"} THEN ${then}.${withProof ? proof : ""}\n`;
const body = (...acs) => `## Acceptance checks\n\n${acs.join("")}${scope}`;

test("AC-2080-1: WHEN an `auto` check has no `Proof —` line THEN readiness prints a warning naming its ID", () => {
  const result = check(body(ac(1), ac(2, "it shows their items", false)));
  assert.equal(result.status, 0);
  assert.match(result.out, /warning: AC-9-2 has no "Proof —" line/);
  assert.doesNotMatch(result.out, /AC-9-1 has no/);
});

test("AC-2080-1: WHEN a check quotes the proof marker THEN both warnings still reach the writer", () => {
  const result = check(body("- [ ] `auto` AC-9-1: WHEN the page mentions `Proof —` (catches: a build that reads quoted markers) THEN existing tests pass.\n"));
  assert.equal(result.status, 0);
  assert.match(result.out, /AC-9-1 has no "Proof —" line/);
  assert.match(result.out, /AC-9-1 only says existing tests pass/);
});

test("AC-2080-1: WHEN a proof line is empty THEN later text and the next check's proof cannot fill it", () => {
  const result = check(body(ac(1, "existing tests pass", false), "  Proof —   \n  Another note.\n", ac(2)));
  assert.equal(result.status, 0);
  assert.match(result.out, /AC-9-1 has no "Proof —" line/);
  assert.match(result.out, /AC-9-1 only says existing tests pass/);
  assert.doesNotMatch(result.out, /AC-9-2 has no/);
});

test("AC-2080-2: WHEN two checks carry AC-9-2 THEN readiness fails", () => {
  const result = check(body(ac(1), ac(2), ac(2, "it hides nothing")));
  assert.equal(result.status, 1);
  assert.match(result.err, /Repeated check ID: AC-9-2/);
});

test("AC-2080-3: WHEN a check's THEN is \"existing tests pass\" THEN readiness warns", () => {
  const result = check(body(ac(1, "existing tests pass")));
  assert.equal(result.status, 0);
  assert.match(result.out, /warning: AC-9-1 only says existing tests pass/);
  assert.doesNotMatch(check(body(ac(1))).out, /existing tests/);
});

test("AC-2080-3: WHEN the condition quotes THEN the readiness warning still reaches the writer", () => {
  for (const quoted of ['"THEN"', "'THEN'", "“THEN”", "‘THEN’", "`THEN`", '"say \\"THEN\\" now"']) {
    const result = check(body(`- [ ] \`auto\` AC-9-1: WHEN the parser sees ${quoted} in a string THEN existing tests pass.${proof}\n`));
    assert.equal(result.status, 0, quoted);
    assert.equal(result.err, "", quoted);
    assert.match(result.out, /warning: AC-9-1 only says existing tests pass/, quoted);
    assert.doesNotMatch(result.out, /has no/, quoted);
  }
});

for (const claim of [
  "WHEN the label reads ‘Don’t print THEN’ THEN existing tests pass.",
  'WHEN the panel is 6" wide THEN "existing tests pass".',
]) {
  test(`AC-2080-3: ${claim} Readiness warns.`, () => {
    const result = check(body(`- [ ] \`auto\` AC-9-1: ${claim}${proof}\n`));
    assert.equal(result.status, 0);
    assert.equal(result.err, "");
    assert.match(result.out, /^warning: AC-9-1 only says existing tests pass\.[^\n]*\n$/);
  });
}

test("AC-2080-4: WHEN an older issue body without proofs is checked THEN it still passes (warnings only)", () => {
  const result = check(body(ac(1, "it shows their items", false), ac(3, "it hides nothing", false)));
  assert.equal(result.status, 0);
  assert.equal(result.err, "");
  assert.match(result.out, /AC-9-1 has no/);
  assert.match(result.out, /AC-9-<n> numbers skip or start late: 1, 3/);
});

test("AC-2080-5: WHEN the template and the skill's template copy differ THEN the sync check fails", () => {
  const master = readFileSync(join(root, ".agents/skills/issues/templates/slice.md"), "utf8");
  assert.match(master, /Proof —/);
  assert.match(master, /Blocks start:[\s\S]*Blocks merge:[\s\S]*Already satisfied:/);
  // A scratch copy of the tracked files, so no other test sees the changed template.
  const repo = tmp("onrails-sync-");
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, env: safeEnv(), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0").filter(Boolean);
  for (const path of tracked) {
    if (!existsSync(join(root, path))) continue;
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    cpSync(join(root, path), join(repo, path));
  }
  const run = () => spawnSync(process.execPath, ["scripts/sync-skills.mjs", "--check"], { cwd: repo, encoding: "utf8", env: safeEnv() });
  assert.equal(run().status, 0);
  writeFileSync(join(repo, ".github/ISSUE_TEMPLATE/slice.md"), `${master}\nDrift.\n`);
  const drifted = run();
  assert.notEqual(drifted.status, 0);
  assert.match(String(drifted.stdout) + String(drifted.stderr), /slice\.md/);
});

// #3206: an issue built as several pull requests gives each `### Slice <k>:` section its own check, Proof line and
// Fence, and every fenced file sits on the parent Modules line.
const sliceAc = (n, { withProof = true } = {}) =>
  `- \`auto\` AC-9-${n}: WHEN slice ${n} runs THEN it writes its file${withProof ? "" : " (catches: a build that writes nothing)"}.${withProof ? `\n  Proof — the slice ${n} test; catches: a build that writes nothing.` : ""}\n`;
const sliced = ({ modules = "lib/a.mjs, lib/b.mjs", one = sliceAc(1), two = sliceAc(2), fence2 = "lib/b.mjs" } = {}) =>
  `## Touches\n\n- **Modules:** ${modules}\n\n## Slices\n\n- [ ] One\n- [ ] Two\n\n### Slice 1: One\n\nFence: lib/a.mjs.\n\n${one}\n### Slice 2: Two\n\nFence: ${fence2}.\n\n${two}${scope}`;

test("AC-3206-2: WHEN one of two slice sections lacks its own check and proof or names a file outside the parent list THEN readiness identifies the second slice and fails", async (t) => {
  await t.test("two slices, each with its own check, proof and fence on the parent list, pass", () => {
    const result = check(sliced());
    assert.equal(result.status, 0, result.err);
    assert.equal(result.err, "");
    assert.doesNotMatch(result.out, /Slice/);
  });

  await t.test("a second slice with no check of its own fails, though the first slice has two", () => {
    const result = check(sliced({ one: sliceAc(1) + sliceAc(2), two: "" }));
    assert.equal(result.status, 1);
    assert.match(result.err, /Slice 2 \(Two\) has no acceptance check of its own/);
    assert.doesNotMatch(result.err, /Slice 1/);
  });

  await t.test("a second slice whose check has no Proof line fails, and restoring the proof passes", () => {
    const missing = check(sliced({ two: sliceAc(2, { withProof: false }) }));
    assert.equal(missing.status, 1);
    assert.match(missing.err, /Slice 2 \(Two\) has no Proof line of its own/);
    assert.doesNotMatch(missing.err, /Slice 1/);
    assert.equal(check(sliced()).status, 0);
  });

  await t.test("a second slice that fences a file outside the parent list fails, naming the slice and the file", () => {
    const result = check(sliced({ fence2: "lib/b.mjs, lib/c.mjs" }));
    assert.equal(result.status, 1);
    assert.match(result.err, /Slice 2 \(Two\) writes lib\/c\.mjs, which the Modules line doesn't list/);
    assert.doesNotMatch(result.err, /lib\/b\.mjs|Slice 1/);
  });

  await t.test("a parent folder covers a slice's file", () => {
    assert.equal(check(sliced({ modules: "lib" })).status, 0);
  });

  await t.test("slices with no Modules line fail", () => {
    const result = check(sliced().replace(/^- \*\*Modules:\*\*.*\n/m, ""));
    assert.equal(result.status, 1);
    assert.match(result.err, /Slices without a Modules line/);
  });

  await t.test("a slice with no Fence line warns", () => {
    const result = check(sliced().replace("Fence: lib/b.mjs.\n", ""));
    assert.equal(result.status, 0, result.err);
    assert.match(result.out, /warning: Slice 2 \(Two\) has no Fence line/);
  });
});
