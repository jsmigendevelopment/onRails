// #2059 round 2, from PR #2069's security review: a crafted tree whose names aren't sorted hides a path from git's
// one-path `ls-tree -- <path>` walk, which stops at the first name that sorts after it, while `ls-tree -r -t` and
// checkout still see the file. Main decides "the head has this artifact" from the whole-tree listing and fails the claim
// with `not a regular file at the head`; e1d138e asked the one-path walk alone and verified it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { git } from "./pr-rules-fakes.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/evidence.mjs", import.meta.url));
const GIT_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const CLAIM = "node -e 0";

/** git's output for `args`, with `input` on stdin, as bytes. */
function raw(dir, args, input) {
  const r = spawnSync("git", args, { cwd: dir, input, env: safeEnv(GIT_ENV) });
  assert.equal(r.status, 0, String(r.stderr));
  return r.stdout;
}

const blob = (dir, text) => String(raw(dir, ["hash-object", "-w", "--stdin"], text)).trim();
/** A tree from `[mode, type, oid, name]` entries; mktree sorts them, as git always writes a tree. */
const tree = (dir, list) => String(raw(dir, ["mktree"], list.map(([mode, type, oid, name]) => `${mode} ${type} ${oid}\t${name}\n`).join(""))).trim();
const commit = (dir, root, parent, msg) => git(dir, "commit-tree", root, ...(parent ? ["-p", parent] : []), "-m", msg).trim();

/** `sorted`, a tree of two entries of the same length, written again with the second first and no check of its order. */
function swapped(dir, sorted) {
  const bytes = raw(dir, ["cat-file", "tree", sorted]);
  const half = bytes.length / 2;
  return String(raw(dir, ["hash-object", "-w", "--literally", "-t", "tree", "--stdin"], Buffer.concat([bytes.subarray(half), bytes.subarray(0, half)]))).trim();
}

/** main: src/a.js and src/b.js. feat's first commit lists src/b.js before src/a.js and holds `evil\n` in src/a.js; its
 * record says src/a.js hashed as `a\n`. The head only adds that record. */
function repo() {
  const dir = tmp("onrails-evidence-unsorted-");
  git(dir, "init", "-q", "-b", "main");
  const [a, b, evil] = ["a\n", "b\n", "evil\n"].map((t) => blob(dir, t));
  const main = commit(dir, tree(dir, [["040000", "tree", tree(dir, [["100644", "blob", a, "a.js"], ["100644", "blob", b, "b.js"]]), "src"]]), null, "main");
  const src = swapped(dir, tree(dir, [["100644", "blob", evil, "a.js"], ["100644", "blob", b, "b.js"]]));
  const feat0 = commit(dir, tree(dir, [["040000", "tree", src, "src"]]), main, "unsorted src");
  const record = { v: 1, issue: 2059, command: CLAIM, exit_code: 0, seconds: 1, sha: feat0, artifacts: { "src/a.js": createHash("sha256").update("a\n").digest("hex") }, at: "2026-12-01T00:00:00.000Z", tool: "evidence.mjs 1" };
  const issue = tree(dir, [["100644", "blob", blob(dir, `${JSON.stringify(record)}\n`), `${feat0}.jsonl`]]);
  const docs = tree(dir, [["040000", "tree", tree(dir, [["040000", "tree", issue, "2059"]]), "evidence"]]);
  const head = commit(dir, tree(dir, [["040000", "tree", docs, "docs"], ["040000", "tree", src, "src"]]), feat0, "feat's record");
  git(dir, "update-ref", "refs/heads/main", main);
  return { dir, head, feat0 };
}

test("#2059 threat 1: WHEN the head's tree lists src/b.js before src/a.js and src/a.js doesn't hash as recorded THEN verify fails with main's line", unixOnly, () => {
  const { dir, head, feat0 } = repo();
  // The fixture does hide the path from the one-path walk, and the whole-tree listing and checkout's reader still see it.
  assert.equal(git(dir, "ls-tree", head, "--", "src/a.js"), "");
  assert.match(git(dir, "ls-tree", "-r", "-t", head), /\tsrc\/a\.js\n/);
  const body = join(tmp("onrails-body-"), "body.md");
  writeFileSync(body, `## Summary\n\nChecks:\n- ${CLAIM}\n`);
  const r = spawnSync(process.execPath, [SCRIPT, "verify", "9", "--repo", "acme/app", "--sha", head, "--body-file", body], { cwd: dir, encoding: "utf8", env: safeEnv(GIT_ENV) });
  // Main 0409954c's output on this repo, word for word.
  assert.equal(r.stdout, `Evidence: fail @ ${head}\n  - artifact src/a.js of "${CLAIM}": not a regular file at the head (docs/evidence/2059/${feat0}.jsonl:1)\n`);
  assert.equal(r.status, 1, r.stderr);
});
