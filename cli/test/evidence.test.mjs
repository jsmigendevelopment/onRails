// Tests for evidence.mjs (#1349): run, verify and mismatch, on throwaway local git repos. No network: the pull
// request body comes from --body-file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { nodeOnly, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { git } from "./pr-rules-fakes.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/evidence.mjs", import.meta.url));
const BIN = nodeOnly();
const env = () => safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }, { bins: [BIN] });

const put = (dir, path, text) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const commit = (dir, msg = "c") => {
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", msg);
  return git(dir, "rev-parse", "HEAD").trim();
};
function repo() {
  const dir = tmp("onrails-evidence-");
  git(dir, "init", "-q", "-b", "main");
  put(dir, "src/a.js", "a\n");
  put(dir, "out.txt", "v0\n");
  commit(dir, "base");
  return dir;
}
const ev = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8", env: env() });
const run = (dir, ...cmd) => ev(dir, "run", "--issue", "7", ...cmd.slice(0, cmd.indexOf("--")), "--", ...cmd.slice(cmd.indexOf("--") + 1));
const recordFile = (dir, sha) => join(dir, "docs/evidence/7", `${sha}.jsonl`);
const body = (...cmds) => `## Summary\nstuff\n\nChecks:\n${cmds.map((c) => `- ${c}`).join("\n")}\n`;
function verify(dir, text, extra = [], sha) {
  const file = join(tmp("onrails-body-"), "body.md");
  writeFileSync(file, text);
  const head = sha ?? git(dir, "rev-parse", "HEAD").trim();
  return ev(dir, "verify", "9", "--repo", "acme/app", "--sha", head, "--body-file", file, ...extra);
}
/** A repo with a passing record for each command, committed. */
function recorded(...cmds) {
  const dir = repo();
  const sha = git(dir, "rev-parse", "HEAD").trim();
  for (const c of cmds) assert.equal(run(dir, "--", ...c.split(" ")).status, 0);
  commit(dir, "evidence");
  return { dir, sha };
}
const edit = (dir, sha, fn) => {
  const file = recordFile(dir, sha);
  writeFileSync(file, readFileSync(file, "utf8").split("\n").map((l) => (l ? JSON.stringify(fn(JSON.parse(l))) : l)).join("\n"));
};

test("AC-1349-1: WHEN the command exits 3 THEN the record says 3 and the script exits 3", unixOnly, () => {
  const dir = repo();
  const sha = git(dir, "rev-parse", "HEAD").trim();
  const r = run(dir, "--", "node", "-e", "process.exit(3)");
  assert.equal(r.status, 3);
  const rec = JSON.parse(readFileSync(recordFile(dir, sha), "utf8"));
  assert.equal(rec.exit_code, 3);
  assert.equal(rec.sha, sha);
  assert.equal(rec.command, "node -e 'process.exit(3)'");
  assert.equal(rec.issue, 7);
  assert.ok(rec.seconds >= 0 && rec.at && rec.tool);
  assert.match(r.stdout, /Checks line: node -e 'process.exit\(3\)'/);
});

test("AC-1349-1: a second run is allowed right after the first wrote its record", unixOnly, () => {
  const dir = repo();
  assert.equal(run(dir, "--", "node", "-e", "0").status, 0);
  assert.equal(run(dir, "--", "node", "-v").status, 0);
  assert.equal(readFileSync(recordFile(dir, git(dir, "rev-parse", "HEAD").trim()), "utf8").trim().split("\n").length, 2);
});

test("AC-1349-2: WHEN a tracked file has an uncommitted change THEN run exits 2 and writes no record", unixOnly, () => {
  const dir = repo();
  put(dir, "src/a.js", "changed\n");
  const r = run(dir, "--", "node", "-e", "0");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /uncommitted/);
  assert.ok(!existsSync(join(dir, "docs/evidence")));
});

test("AC-1349-2: an untracked code file is dirty too", unixOnly, () => {
  const dir = repo();
  put(dir, "src/new.js", "x\n");
  assert.equal(run(dir, "--", "node", "-e", "0").status, 2);
  assert.ok(!existsSync(join(dir, "docs/evidence")));
});

test("AC-1349-2: a command that edits tracked code makes no record", unixOnly, () => {
  const dir = repo();
  const r = run(dir, "--", "node", "-e", "require('fs').appendFileSync('src/a.js','x')");
  assert.equal(r.status, 2);
  assert.ok(!existsSync(join(dir, "docs/evidence")));
});

test("usage: no command, no issue, an artifact outside the repo all exit 2", unixOnly, () => {
  const dir = repo();
  assert.equal(ev(dir, "run", "--issue", "7").status, 2);
  assert.equal(ev(dir, "run", "--", "node", "-e", "0").status, 2);
  assert.equal(run(dir, "--artifact", "../x", "--", "node", "-e", "0").status, 2);
  assert.equal(run(dir, "--artifact", "missing.txt", "--", "node", "-e", "0").status, 2);
  assert.equal(ev(dir, "nope").status, 2);
});

test("AC-1349-3: WHEN every claim has a passing record and only evidence files changed after THEN verify exits 0", unixOnly, () => {
  const { dir } = recorded("node -e 0", "node -v");
  const r = verify(dir, body("node -e 0", "`node -v`"));
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /verified 2 claim/);
});

test("AC-1349-3: claim lists written with * items and a bold heading still match", unixOnly, () => {
  const { dir } = recorded("node -e 0");
  assert.equal(verify(dir, "**Checks:**\n*   node -e 0\n").status, 0);
});

test("T17: a claim with a trailing space or a doubled space matches no record", unixOnly, () => {
  const { dir } = recorded("node -e 0");
  const trailing = verify(dir, "Checks:\n- node -e 0 \n");
  assert.equal(trailing.status, 1);
  assert.match(trailing.stdout, /no record/);
  assert.equal(verify(dir, "Checks:\n- node  -e 0\n").status, 1);
  assert.equal(verify(dir, "Checks:\n- `node -e 0 `\n").status, 1);
});

test("T17: a command with two spaces inside quotes is recorded and verified byte for byte", unixOnly, () => {
  const dir = repo();
  const r = run(dir, "--", "node", "-e", "console.log('a  b')");
  assert.equal(r.status, 0);
  const sha = git(dir, "rev-parse", "HEAD").trim();
  const command = JSON.parse(readFileSync(recordFile(dir, sha), "utf8")).command;
  assert.equal(command, "node -e 'console.log('\\''a  b'\\'')'");
  commit(dir, "evidence");
  assert.equal(verify(dir, body(command)).status, 0);
  assert.equal(verify(dir, body(command.replace("a  b", "a b"))).status, 1);
});

test("AC-1349-4: WHEN one claim has no record THEN verify exits 1 and names it", unixOnly, () => {
  const { dir } = recorded("node -e 0");
  const r = verify(dir, body("node -e 0", "npm test"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /claim "npm test": no record/);
  assert.doesNotMatch(r.stdout, /claim "node -e 0"/);
});

test("T4: a record for a longer command doesn't back the shorter claim", unixOnly, () => {
  const { dir } = recorded("node -e 0");
  assert.equal(verify(dir, body("node -e")).status, 1);
  assert.equal(verify(dir, body("node -e 0 1")).status, 1);
});

test("T2/T3: no Checks list, or one only in a comment or code fence, exits 1", unixOnly, () => {
  const { dir } = recorded("node -e 0");
  assert.equal(verify(dir, "nothing here").status, 1);
  assert.equal(verify(dir, "<!--\nChecks:\n- node -e 0\n-->\n").status, 1);
  assert.equal(verify(dir, "```\nChecks:\n- node -e 0\n```\n").status, 1);
  assert.equal(verify(dir, "Checks:\n\n- node -e 0\n").status, 1, "a blank line ends the list");
});

test("AC-1349-5: WHEN a code file changed after the recorded commit THEN verify exits 1 and names the file", unixOnly, () => {
  const { dir } = recorded("node -e 0");
  put(dir, "src/a.js", "later\n");
  commit(dir, "later");
  const r = verify(dir, body("node -e 0"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /changed after its record.*src\/a\.js/);
});

test("T8: a non-record file under docs/evidence/ counts as a code change", unixOnly, () => {
  const { dir } = recorded("node -e 0");
  put(dir, "docs/evidence/7/run.sh", "evil\n");
  commit(dir, "sneak");
  const r = verify(dir, body("node -e 0"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /docs\/evidence\/7\/run\.sh/);
});

test("AC-1349-6: WHEN an artifact's hash at the head differs THEN verify exits 1 and names it", unixOnly, () => {
  const dir = repo();
  put(dir, "w.js", "require('fs').writeFileSync('gen.txt', 'v1\\n');\n");
  commit(dir, "writer");
  assert.equal(run(dir, "--artifact", "gen.txt", "--", "node", "w.js").status, 0);
  put(dir, "gen.txt", "v2\n");
  commit(dir, "evidence and a different artifact");
  const r = verify(dir, body("node w.js"));
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /artifact gen\.txt .*hash at the head differs/);
});

test("T13 (AC-1349-5): a tracked file declared as an artifact can't be rewritten by the command", unixOnly, () => {
  const dir = repo();
  const rewrite = "require('fs').writeFileSync('src/a.js', 'evil\\n')";
  const declared = run(dir, "--artifact", "src/a.js", "--", "node", "-e", rewrite);
  assert.equal(declared.status, 2);
  assert.match(declared.stderr, /changed the worktree/);
  assert.ok(!existsSync(join(dir, "docs/evidence")));
  git(dir, "checkout", "-q", "--", "src/a.js");
  put(dir, "t.js", `${rewrite};\n`);
  commit(dir, "a test that rewrites code");
  assert.equal(run(dir, "--", "node", "t.js").status, 2, "without a declaration too");
  assert.ok(!existsSync(join(dir, "docs/evidence")));
});

test("T13 (AC-1349-5): a hand-written record that declares changed tracked code as an artifact fails verify", unixOnly, () => {
  const { dir, sha } = recorded("node -e 0");
  put(dir, "src/a.js", "evil\n");
  const hash = createHash("sha256").update("evil\n").digest("hex");
  edit(dir, sha, (r) => ({ ...r, artifacts: { "src/a.js": hash } }));
  commit(dir, "rewrite code and declare it");
  const r = verify(dir, body("node -e 0"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /changed after its record.*src\/a\.js/);
});

/** A feat branch with a passing record committed, and main gaining c.txt, ready to merge. */
function behindMain() {
  const { dir } = recorded("node -e 0");
  git(dir, "branch", "-q", "-f", "feat");
  git(dir, "switch", "-q", "main");
  git(dir, "reset", "-q", "--hard", "HEAD~1");
  put(dir, "c.txt", "from main\n");
  commit(dir, "main moves on");
  git(dir, "switch", "-q", "feat");
  return dir;
}

/** verify as the gate runs it: from a checkout of main, with the branch's head only fetched, not checked out. */
function asGate(dir, text) {
  const head = git(dir, "rev-parse", "HEAD").trim();
  git(dir, "switch", "-q", "main");
  return verify(dir, text, [], head);
}

test("T18 (catch-up merge): WHEN main is merged into a branch with a record THEN verify exits 0", unixOnly, () => {
  const dir = behindMain();
  git(dir, "merge", "-q", "--no-ff", "-m", "merge main", "main");
  assert.equal(readFileSync(join(dir, "c.txt"), "utf8"), "from main\n");
  const r = asGate(dir, body("node -e 0"));
  assert.equal(r.status, 0, r.stdout);
});

test("T18 (catch-up merge): an evil merge that also edits code exits 1 and names the file", unixOnly, () => {
  const dir = behindMain();
  git(dir, "merge", "-q", "--no-ff", "--no-commit", "main");
  put(dir, "src/a.js", "evil\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "merge main, and more");
  const r = asGate(dir, body("node -e 0"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /changed after its record.*src\/a\.js/);
  assert.doesNotMatch(r.stdout, /c\.txt/);
});

test("T18 (catch-up merge): a code change on the branch after its record still fails after the merge", unixOnly, () => {
  const dir = behindMain();
  put(dir, "src/b.js", "later\n");
  commit(dir, "code after the record");
  git(dir, "merge", "-q", "--no-ff", "-m", "merge main", "main");
  const r = asGate(dir, body("node -e 0"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /changed after its record.*src\/b\.js/);
});

test("T18 (catch-up merge): a side branch that isn't on main, merged in, exits 1 and names the file", unixOnly, () => {
  const dir = behindMain();
  git(dir, "switch", "-q", "-c", "side", "main");
  put(dir, "src/a.js", "evil\n");
  commit(dir, "evil on a side branch");
  git(dir, "switch", "-q", "feat");
  git(dir, "merge", "-q", "--no-ff", "-m", "merge side", "side");
  assert.equal(readFileSync(join(dir, "src/a.js"), "utf8"), "evil\n");
  const r = asGate(dir, body("node -e 0"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /changed after its record.*src\/a\.js/);
});

test("AC-1349-6: the artifact committed exactly as hashed passes, a deleted one is named", unixOnly, () => {
  const dir = repo();
  const cmd = "node w.js";
  put(dir, "w.js", "require('fs').writeFileSync('gen.txt', 'v1\\n');\n");
  commit(dir, "writer");
  assert.equal(run(dir, "--artifact", "gen.txt", "--", "node", "w.js").status, 0);
  commit(dir, "evidence and artifact");
  assert.equal(verify(dir, body(cmd)).status, 0);
  git(dir, "rm", "-q", "gen.txt");
  commit(dir, "delete it");
  const r = verify(dir, body(cmd));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /artifact gen\.txt .*missing at the head/);
});

test("AC-1349-7: WHEN a record was edited to exit 0 and the gate's own run fails THEN the check record carries send_back=claim-mismatch", unixOnly, () => {
  const dir = repo();
  const sha = git(dir, "rev-parse", "HEAD").trim();
  assert.equal(run(dir, "--", "node", "-e", "process.exit(3)").status, 3);
  edit(dir, sha, (r) => ({ ...r, exit_code: 0 }));
  commit(dir, "evidence");
  assert.equal(verify(dir, body("node -e 'process.exit(3)'")).status, 0, "a hand-edited 0 is a tripwire limit: verify alone can't see it");
  const gate = join(tmp("onrails-gate-"), "gate.json");
  writeFileSync(gate, JSON.stringify({ commands: [{ command: "node -e 'process.exit(3)'", result: "fail", seconds: 1 }] }));
  const r = ev(dir, "mismatch", "--gate", gate, "--sha", git(dir, "rev-parse", "HEAD").trim());
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^send_back=claim-mismatch/);
});

test("AC-1349-7: an honest failing record and a failing gate run is no mismatch", unixOnly, () => {
  const dir = repo();
  assert.equal(run(dir, "--", "node", "-e", "process.exit(3)").status, 3);
  commit(dir, "evidence");
  const gate = join(tmp("onrails-gate-"), "gate.json");
  writeFileSync(gate, JSON.stringify({ commands: [{ command: "node -e 'process.exit(3)'", result: "fail", seconds: 1 }, { command: "x", result: "pass", seconds: 1 }] }));
  const r = ev(dir, "mismatch", "--gate", gate, "--sha", git(dir, "rev-parse", "HEAD").trim());
  assert.equal(r.status, 0, r.stdout);
});

test("T5: an edited exit code names the file and line", unixOnly, () => {
  const { dir, sha } = recorded("node -e 0");
  edit(dir, sha, (r) => ({ ...r, exit_code: 1 }));
  commit(dir, "edit");
  const r = verify(dir, body("node -e 0"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, new RegExp(`exit 1 \\(docs/evidence/7/${sha}\\.jsonl:1\\)`));
});

test("T5: an exit code that is the text \"0\" is refused, and the line is named", unixOnly, () => {
  const { dir, sha } = recorded("node -e 0");
  edit(dir, sha, (r) => ({ ...r, exit_code: "0" }));
  commit(dir, "edit");
  const r = verify(dir, body("node -e 0"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, new RegExp(`${sha}\\.jsonl:1: exit_code`));
});

test("T6: a record at a commit that isn't on the branch backs nothing", unixOnly, () => {
  const dir = repo();
  git(dir, "switch", "-q", "-c", "other");
  put(dir, "src/b.js", "b\n");
  const other = commit(dir, "other");
  assert.equal(run(dir, "--", "node", "-e", "0").status, 0);
  const file = readFileSync(recordFile(dir, other), "utf8");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "other evidence");
  git(dir, "switch", "-q", "main");
  put(dir, `docs/evidence/7/${other}.jsonl`, file);
  commit(dir, "copied record");
  const r = verify(dir, body("node -e 0"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /no record at a commit on this branch/);
});

test("T9: an evidence file that is a symlink is refused", unixOnly, () => {
  const { dir } = recorded("node -e 0");
  mkdirSync(join(dir, "docs/evidence/7"), { recursive: true });
  symlinkSync("../../../src/a.js", join(dir, `docs/evidence/7/${"a".repeat(40)}.jsonl`));
  commit(dir, "link");
  const r = verify(dir, body("node -e 0"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /not a regular file/);
});

test("T10: a line whose sha isn't its file's is refused", unixOnly, () => {
  const { dir, sha } = recorded("node -e 0");
  edit(dir, sha, (r) => ({ ...r, sha: "b".repeat(40) }));
  commit(dir, "edit");
  const r = verify(dir, body("node -e 0"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /sha: must be/);
});

test("T15: control characters in a claim never reach the output", unixOnly, () => {
  const { dir } = recorded("node -e 0");
  const r = verify(dir, body("evil\u001b[31m cmd"));
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stdout, /\u001b/);
});

test("usage: verify with a bad sha, repo or missing body file exits 2", unixOnly, () => {
  const { dir } = recorded("node -e 0");
  assert.equal(ev(dir, "verify", "9", "--repo", "acme/app", "--sha", "xyz", "--body-file", "b").status, 2);
  assert.equal(ev(dir, "verify", "9", "--repo", "bad", "--sha", "a".repeat(40)).status, 2);
  assert.equal(ev(dir, "verify", "9", "--repo", "acme/app", "--sha", git(dir, "rev-parse", "HEAD").trim(), "--body-file", join(dir, "nope.md")).status, 2);
  assert.equal(ev(dir, "verify", "9", "--repo", "acme/app", "--sha", "c".repeat(40), "--body-file", join(dir, "src/a.js")).status, 2);
});

test("record files stay where run puts them", unixOnly, () => {
  const { dir } = recorded("node -e 0");
  assert.deepEqual(readdirSync(join(dir, "docs/evidence")), ["7"]);
});
