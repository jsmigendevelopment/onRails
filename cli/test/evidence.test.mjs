// Tests for evidence.mjs (#1349): run, verify and mismatch, on throwaway local git repos. No network: the pull
// request body comes from --body-file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fake, nodeOnly, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { findCommand } from "../src/system.mjs";
import { git } from "./pr-rules-fakes.mjs";
import * as evidence from "../../.agents/skills/coordinate/scripts/evidence.mjs";
import { KINDS, dayFolder, fileName } from "../../.agents/skills/coordinate/scripts/insights-record.mjs";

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

test("AC-1349-6: a generated artifact left uncommitted passes, and committing it later fails as a change", unixOnly, () => {
  const dir = repo();
  const cmd = "node w.js";
  put(dir, "w.js", "require('fs').writeFileSync('gen.txt', 'v1\\n');\n");
  commit(dir, "writer");
  assert.equal(run(dir, "--artifact", "gen.txt", "--", "node", "w.js").status, 0);
  git(dir, "add", "docs/evidence");
  git(dir, "commit", "-q", "-m", "evidence only");
  assert.equal(verify(dir, body(cmd)).status, 0, "the artifact isn't at the head: nothing to compare");
  commit(dir, "the artifact, exactly as hashed");
  const r = verify(dir, body(cmd));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /changed after its record.*gen\.txt/);
});

test("T19 (AC-1349-5): a new code file made by the command as an artifact fails verify once committed", unixOnly, () => {
  const dir = repo();
  put(dir, "w.js", "require('fs').writeFileSync('src/b.js', 'module.exports = 2;\\n');\n");
  commit(dir, "writer");
  assert.equal(run(dir, "--artifact", "src/b.js", "--", "node", "w.js").status, 0);
  commit(dir, "evidence and the new code file");
  const r = verify(dir, body("node w.js"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /changed after its record.*src\/b\.js/);
});

test("T19 (AC-1349-5): the same with a case variant of a tracked file's name", unixOnly, () => {
  const dir = repo();
  put(dir, "w.js", "require('fs').writeFileSync('src/A.js', 'x\\n');\n");
  commit(dir, "writer");
  assert.equal(run(dir, "--artifact", "src/A.js", "--", "node", "w.js").status, 0);
  commit(dir, "evidence and the case variant");
  const r = verify(dir, body("node w.js"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /src\/A\.js/);
});

/** verify from a checkout of main, for a head given by sha. */
function asGateAt(dir, sha, text) {
  git(dir, "switch", "-q", "-f", "main");
  return verify(dir, text, [], sha);
}

/** A branch whose a.js was edited before its record (record commit R, evidence commit E), and main = base + d.txt (m0). */
function branchEditedThenMainMoved() {
  const dir = repo();
  git(dir, "switch", "-q", "-c", "feat");
  put(dir, "src/a.js", "branch\n");
  commit(dir, "branch edit");
  assert.equal(run(dir, "--", "node", "-e", "0").status, 0);
  commit(dir, "evidence");
  git(dir, "switch", "-q", "main");
  put(dir, "d.txt", "m\n");
  const m0 = commit(dir, "main moves on");
  return { dir, m0, e: git(dir, "rev-parse", "feat").trim() };
}

/** A commit made by hand: the tree of `base` with `paths` taken from `from`, and these parents. */
function forged(dir, base, from, paths, ...parents) {
  git(dir, "switch", "-q", "-f", "--detach", base);
  git(dir, "checkout", "-q", from, "--", ...paths);
  const tree = git(dir, "write-tree").trim();
  git(dir, "reset", "-q", "--hard");
  return git(dir, "commit-tree", tree, ...parents.flatMap((p) => ["-p", p]), "-m", "forged").trim();
}

test("T20 (catch-up merge): a forged merge that resets a file to main's older version exits 1", unixOnly, () => {
  const { dir, m0, e } = branchEditedThenMainMoved();
  const head = forged(dir, e, m0, ["src/a.js", "d.txt"], e, m0);
  const r = asGateAt(dir, head, body("node -e 0"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /changed after its record.*src\/a\.js/);
});

test("T20 (catch-up merge): a no-op merge whose second parent is already in the branch exits 1", unixOnly, () => {
  const { dir, m0, e } = branchEditedThenMainMoved();
  git(dir, "switch", "-q", "feat");
  git(dir, "merge", "-q", "--no-ff", "-m", "merge main", "main");
  const merged = git(dir, "rev-parse", "HEAD").trim();
  const head = forged(dir, merged, m0, ["src/a.js"], merged, m0);
  const r = asGateAt(dir, head, body("node -e 0"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /changed after its record.*src\/a\.js/);
  assert.notEqual(e, merged);
});

test("T20 (catch-up merge): a conflict resolved with --theirs exits 1", unixOnly, () => {
  const { dir } = branchEditedThenMainMoved();
  put(dir, "src/a.js", "main\n");
  commit(dir, "main edits a.js too");
  git(dir, "switch", "-q", "feat");
  assert.throws(() => git(dir, "merge", "--no-ff", "--no-commit", "main"));
  git(dir, "checkout", "--theirs", "--", "src/a.js");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "merge main, theirs");
  const r = asGate(dir, body("node -e 0"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /changed after its record.*src\/a\.js/);
});

/** Both sides edit `file` after the base commit: the branch before its record, main after. The loop's own `git merge main`
 * must be clean. Returns the repo on the branch, at the merge. */
function bothEdited(file, base, branchEdit, mainEdit, attributes = "") {
  const dir = repo();
  if (attributes) put(dir, ".gitattributes", attributes);
  put(dir, file, base);
  commit(dir, "base with the file");
  git(dir, "switch", "-q", "-c", "feat");
  put(dir, file, branchEdit);
  commit(dir, "branch edit");
  assert.equal(run(dir, "--", "node", "-e", "0").status, 0);
  commit(dir, "evidence");
  git(dir, "switch", "-q", "main");
  put(dir, file, mainEdit);
  commit(dir, "main edit");
  git(dir, "switch", "-q", "feat");
  git(dir, "merge", "-q", "--no-ff", "-m", "merge main", "main");
  return dir;
}
const CHANGELOG = (...lines) => `# Changelog\n## Unreleased\n${lines.map((l) => `- ${l}\n`).join("")}\n## 1.0\n- old\n`;

test("T18 (catch-up merge): a CHANGELOG both sides added a line to, merged by merge=union, exits 0", unixOnly, () => {
  const dir = bothEdited("CHANGELOG.md", CHANGELOG(), CHANGELOG("branch line"), CHANGELOG("main line"), "CHANGELOG.md merge=union\n");
  const merged = readFileSync(join(dir, "CHANGELOG.md"), "utf8");
  assert.ok(merged.includes("branch line") && merged.includes("main line"), "the union kept both lines");
  const r = asGate(dir, body("node -e 0"));
  assert.equal(r.status, 0, r.stdout);
});

test("T18 (catch-up merge): both sides editing different lines of one file, merged clean, exits 0", unixOnly, () => {
  const lines = (a, b) => `{\n  "a": ${a},\n  "x": 0,\n  "y": 0,\n  "z": 0,\n  "b": ${b}\n}\n`;
  const dir = bothEdited("m.json", lines(1, 1), lines(2, 1), lines(1, 2));
  assert.equal(readFileSync(join(dir, "m.json"), "utf8"), lines(2, 2));
  const r = asGate(dir, body("node -e 0"));
  assert.equal(r.status, 0, r.stdout);
});

test("T18 (catch-up merge): the CHANGELOG edited after the union merge exits 1 and names it", unixOnly, () => {
  const dir = bothEdited("CHANGELOG.md", CHANGELOG(), CHANGELOG("branch line"), CHANGELOG("main line"), "CHANGELOG.md merge=union\n");
  put(dir, "CHANGELOG.md", `${readFileSync(join(dir, "CHANGELOG.md"), "utf8")}- sneaked in\n`);
  commit(dir, "edit after the merge");
  const r = asGate(dir, body("node -e 0"));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /changed after its record.*CHANGELOG\.md/);
});

/** verify from main under a git that has no `merge-tree --write-tree`, as git before 2.38 (the stand-in carry's tests use):
 * the merge is redone in a throwaway clone. `refused` says the stand-in was asked, so that path ran. */
function underOldGit(dir, text) {
  const bin = tmp("onrails-old-git-");
  const log = join(bin, "refused.log");
  fake(bin, "git", `#!/bin/sh
tree=no; write=no
for a in "$@"; do
  [ "$a" = merge-tree ] && tree=yes
  [ "$a" = --write-tree ] && write=yes
done
if [ $tree = yes ] && [ $write = yes ]; then echo "$*" >> '${log}'; echo "usage: git merge-tree <base> <a> <b>" >&2; exit 129; fi
exec '${findCommand("git")}' "$@"
`);
  const head = git(dir, "rev-parse", "HEAD").trim();
  git(dir, "switch", "-q", "-f", "main");
  const file = join(tmp("onrails-body-"), "body.md");
  writeFileSync(file, text);
  const childEnv = safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }, { bins: [bin, BIN] });
  const r = spawnSync(process.execPath, [SCRIPT, "verify", "9", "--repo", "acme/app", "--sha", head, "--body-file", file], { cwd: dir, encoding: "utf8", env: childEnv });
  return { ...r, refused: existsSync(log) };
}

test("T21 (old git): a clean catch-up merge exits 0 when git has no merge-tree --write-tree", unixOnly, () => {
  const dir = behindMain();
  git(dir, "merge", "-q", "--no-ff", "-m", "merge main", "main");
  const r = underOldGit(dir, body("node -e 0"));
  assert.ok(r.refused, "the stand-in refused merge-tree --write-tree, so the clone did the merge");
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("T21 (old git): a conflict resolved by hand exits 1 when git has no merge-tree --write-tree", unixOnly, () => {
  const { dir } = branchEditedThenMainMoved();
  put(dir, "src/a.js", "main\n");
  commit(dir, "main edits a.js too");
  git(dir, "switch", "-q", "feat");
  assert.throws(() => git(dir, "merge", "--no-ff", "--no-commit", "main"));
  git(dir, "checkout", "--theirs", "--", "src/a.js");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "merge main, theirs");
  const r = underOldGit(dir, body("node -e 0"));
  assert.ok(r.refused);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /changed after its record.*src\/a\.js/);
});

test("T20 (catch-up merge): two real catch-up merges in a row exit 0", unixOnly, () => {
  const dir = behindMain();
  git(dir, "merge", "-q", "--no-ff", "-m", "merge main", "main");
  git(dir, "switch", "-q", "main");
  put(dir, "e.txt", "more\n");
  commit(dir, "main moves again");
  git(dir, "switch", "-q", "feat");
  git(dir, "merge", "-q", "--no-ff", "-m", "merge main again", "main");
  const r = asGate(dir, body("node -e 0"));
  assert.equal(r.status, 0, r.stdout);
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

// #1638: a finish record committed after the evidence. A valid job record and the exact name the writer gives it.
const FINISH = "docs/insights/2026-12-07/1015-job-9-abc123.json";
const finish = (extra = {}) => `${JSON.stringify({ v: 1, kind: "job", at: "2026-12-07T10:15:00.000Z", issue: 7, pr: 9, sha: "a".repeat(40), job: "build", tool: "claude-code", model: "unknown", effort: "unknown", outcome: "finished", ...extra }, null, 2)}\n`;
const EARLIER = "docs/insights/2026-12-06/0900-job-7-def456.json";
const earlier = finish({ at: "2026-12-06T09:00:00.000Z", pr: null, sha: null, outcome: "started" });
/** A repo with a passing record for `node -e 0`, an earlier insights record committed before it, and `add` after it. */
function after(add) {
  const dir = repo();
  put(dir, EARLIER, earlier);
  commit(dir, "earlier record");
  assert.equal(run(dir, "--", "node", "-e", "0").status, 0);
  commit(dir, "evidence");
  add(dir);
  return verify(dir, body("node -e 0"));
}
const refused = (r, path) => {
  assert.equal(r.status, 1, r.stdout);
  assert.ok(r.stdout.includes("changed after its record") && r.stdout.includes(path), r.stdout);
};

test("AC-1638-1: WHEN a finish record is committed after a passing evidence record, with no other change THEN verify exits 0", unixOnly, () => {
  const r = after((dir) => {
    put(dir, FINISH, finish());
    commit(dir, "finish record");
  });
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /verified 1 claim/);
});

test("AC-1638-2: WHEN a commit after the evidence record modifies an insights record THEN verify exits 1 and names the path", unixOnly, () => {
  refused(after((dir) => {
    put(dir, EARLIER, finish({ at: "2026-12-06T09:00:00.000Z", pr: null, sha: null, outcome: "finished" }));
    commit(dir, "rewrite");
  }), EARLIER);
});

test("AC-1638-2: WHEN a commit after the evidence record deletes an insights record THEN verify exits 1 and names the path", unixOnly, () => {
  refused(after((dir) => {
    git(dir, "rm", "-q", EARLIER);
    commit(dir, "delete");
  }), EARLIER);
});

test("AC-1638-3: WHEN code or a script is saved under a record's name THEN verify exits 1 and names the path", unixOnly, () => {
  refused(after((dir) => {
    put(dir, FINISH, "#!/bin/sh\nrm -rf ~\n");
    commit(dir, "script");
  }), FINISH);
});

test("AC-1638-3: WHEN a link sits at a record's path THEN verify exits 1 and names the path", unixOnly, () => {
  refused(after((dir) => {
    mkdirSync(dirname(join(dir, FINISH)), { recursive: true });
    symlinkSync("../../../src/a.js", join(dir, FINISH));
    commit(dir, "link");
  }), FINISH);
});

test("AC-1638-3: WHEN a submodule sits at a record's path THEN verify exits 1 and names the path", unixOnly, () => {
  refused(after((dir) => {
    git(dir, "update-index", "--add", "--cacheinfo", `160000,${git(dir, "rev-parse", "HEAD").trim()},${FINISH}`);
    git(dir, "commit", "-q", "-m", "gitlink");
  }), FINISH);
});

test("AC-1638-3: WHEN an executable file sits at a record's path THEN verify exits 1 and names the path", unixOnly, () => {
  refused(after((dir) => {
    put(dir, FINISH, finish());
    chmodSync(join(dir, FINISH), 0o755);
    commit(dir, "executable");
  }), FINISH);
});

test("AC-1638-3: WHEN a valid record sits one folder deeper THEN verify exits 1 and names the path", unixOnly, () => {
  const deeper = "docs/insights/2026-12-07/x/1015-job-9-abc123.json";
  refused(after((dir) => {
    put(dir, deeper, finish());
    commit(dir, "deeper");
  }), deeper);
});

test("AC-1638-3: WHEN a record's name holds a control character THEN verify exits 1 and names the path", unixOnly, () => {
  const odd = "docs/insights/2026-12-07/1015-job-9-abc12\u0001.json";
  const r = after((dir) => {
    put(dir, odd, finish());
    commit(dir, "control");
  });
  refused(r, "docs/insights/2026-12-07/1015-job-9-abc12?.json");
  assert.doesNotMatch(r.stdout, /\u0001/);
});

test("AC-1638-3: WHEN a path only looks like a record's THEN the name check refuses it", () => {
  assert.ok(evidence.INSIGHTS.test(FINISH));
  assert.ok(evidence.INSIGHTS.test("docs/insights/2026-12-07/1015-fix-round-9-abc123.json"));
  for (const p of ["docs/insights/../x", "docs/insights/2026-12-07/../1015-job-9-abc123.json", "docs/insights/2026-12-07/1015-job-9-abc123.json.sh",
    "x/docs/insights/2026-12-07/1015-job-9-abc123.json", "docs/insights/2026-12-07/1015-job-9-abc123.json\n", "docs/insights/2026-12-07/1015-job-9-ABC123.json",
    "docs/insights/2026-12-07/x/1015-job-9-abc123.json", "docs/insights/2026-12-07/1015-job-9-abc12\u0001.json"]) assert.ok(!evidence.INSIGHTS.test(p), p);
});

test("AC-1638-3: WHEN a file under a record's name doesn't match the record inside THEN verify exits 1 and names the path", unixOnly, () => {
  const other = "docs/insights/2026-12-07/1016-job-9-abc123.json";
  refused(after((dir) => {
    put(dir, other, finish());
    commit(dir, "misnamed");
  }), other);
});

test("AC-1638-3: WHEN a record is over 16 KiB THEN verify exits 1 and names the path", unixOnly, () => {
  const big = finish({ model: "m".repeat(17000) });
  assert.ok(Buffer.byteLength(big) > 16384);
  refused(after((dir) => {
    put(dir, FINISH, big);
    commit(dir, "big");
  }), FINISH);
});

test("AC-1638-1: WHEN the writer names a record of any kind THEN the name check accepts it", () => {
  for (const kind of Object.keys(KINDS)) {
    for (const record of [{ kind, at: "2026-12-07T00:05:00.000Z", pr: 9 }, { kind, at: "2026-12-31T23:59:59.999Z", issue: 1638 }, { kind, at: "2026-01-01T12:00:00Z" }]) {
      const path = `${dayFolder(record)}/${fileName(record)}`;
      assert.ok(evidence.INSIGHTS.test(path), path);
    }
  }
});

test("AC-1638-3: the record-name check is linear on hostile names", () => {
  const started = process.hrtime.bigint();
  for (const p of [`docs/insights/2026-12-07/1015-${"a-".repeat(100000)}!`, `docs/insights/2026-12-07/1015-${"a".repeat(200000)}-1-`, `docs/insights/2026-12-07/1015-job-${"9".repeat(200000)}-x`]) assert.ok(!evidence.INSIGHTS.test(p));
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 1000, "the check took over a second");
});

test("AC-1638-4: WHEN a commit after the evidence record changes a code file THEN verify exits 1, a finish record beside it or not", unixOnly, () => {
  refused(after((dir) => {
    put(dir, "src/a.js", "later\n");
    put(dir, FINISH, finish());
    commit(dir, "code and a finish record");
  }), "src/a.js");
});

test("AC-1638-5: WHEN build/SKILL.md is read THEN it says the finish record needs no new evidence run", () => {
  const skill = readFileSync(fileURLToPath(new URL("../../.agents/skills/build/SKILL.md", import.meta.url)), "utf8");
  assert.match(skill, /finish record needs no new evidence run/);
});
