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
