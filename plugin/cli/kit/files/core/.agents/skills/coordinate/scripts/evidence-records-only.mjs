// Whether a pull request head only adds insights records (#2045): what `evidence.mjs verify` accepts with no `Checks:`
// list. Its own file to keep evidence.mjs under the file limit. Proved commit by commit from git objects, never from the
// body, the branch name or a label, and fail-closed: any error or doubt is "not records-only".
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CAP, recordProblem } from "./insights-land.mjs";
import { git } from "./pr-size-trust.mjs";

// An insights record's whole path, <day>/<hhmm>-<kind>-<n>-<id>.json (kinds may hold a hyphen: fix-round). Linear: a
// `-` is followed by a letter in the kind group and by a digit after it, so no part can match two ways (#1638).
export const INSIGHTS = /^docs\/insights\/\d{4}-\d{2}-\d{2}\/\d{4}-[a-z]+(?:-[a-z]+)*-\d+-[0-9a-f]{6}\.json$/;
const SHA = /^[0-9a-f]{40}$/;
/** Main as the verifier's checkout has it, read as this exact ref: never a tag or a branch with a lookalike name. */
const MAIN = "refs/remotes/origin/main";
// A records pull request has a few commits. More than this is no records pull request, and bounds the work.
const MAX_COMMITS = 50;
// Round 3's settings, kept on every call (#2045): a replace ref swaps a commit, a tree or a blob, and a grafts file or a
// patched commit-graph gives a commit other parents. The fresh repository below has none of them; these say so twice.
const PLAIN = ["--no-replace-objects", "-c", "core.useReplaceRefs=false", "-c", "core.commitGraph=false", "-c", "advice.graftFileDeprecated=false"];
const ENV = { GIT_NO_REPLACE_OBJECTS: "1", GIT_GRAFT_FILE: "/dev/null" };
const run = (dir, args, encoding = "utf8") => git([...PLAIN, ...args], { cwd: dir, encoding, env: ENV });

/** True when `a` is in the history of `b`. An error proves nothing, so it is false too. */
function ancestor(dir, a, b) {
  try {
    run(dir, ["merge-base", "--is-ancestor", a, b]);
    return true;
  } catch {
    return false;
  }
}

/** The commit refs/remotes/origin/main names in the verifier's checkout, or null: no such ref. */
function mainRef(dir) {
  const [sha, ref] = run(dir, ["show-ref", "--verify", MAIN]).trim().split(" ");
  return ref === MAIN && SHA.test(sha) ? sha : null;
}

/** A new bare repository in `temp` that holds main's commit and the head, with their history, and nothing of the
 * verifier's checkout: no template, so no hooks or info/attributes; no config but git init's, so no merge driver; no
 * working tree or HEAD commit, so no .gitattributes; no grafts, replace ref, commit-graph, alternates or shallow file.
 * The fetch re-hashes every object it gets and checks the history of each ref it writes is whole, so an object in the
 * checkout whose name and content disagree fails it. Whatever the checkout's own state does to the sending side can only
 * fail it too. A ref the fetch rejects (a shallow root, with exit 0) leaves its history unchecked, so both refs must be
 * there, on the exact commits. */
function fresh(temp, dir, main, head) {
  const source = run(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim();
  const repo = join(temp, "proof.git");
  run(temp, ["init", "-q", "--bare", "--template=", repo]);
  const refs = [["refs/proof/main", main], ["refs/proof/head", head]];
  const fetch = ["fetch", "-q", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", source];
  run(repo, ["-c", "gc.auto=0", "-c", "maintenance.auto=false", ...fetch, ...refs.map(([ref, sha]) => `+${sha}:${ref}`)]);
  for (const [ref, sha] of refs) {
    if (run(repo, ["show-ref", "--verify", ref]).trim() !== `${sha} ${ref}`) throw new Error(`the fetch left ${ref} off ${sha}`);
  }
  return repo;
}

/** Each path that differs between two commits, with its status and its mode and blob at `to`. Plumbing, no renames,
 * and no submodule hidden whatever the config says. */
function changes(dir, from, to) {
  const parts = run(dir, ["diff-tree", "-r", "-z", "--no-renames", "--no-abbrev", "--ignore-submodules=none", from, to]).split("\0");
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [, mode, , oid, status] = parts[i].slice(1).split(" ");
    out.push({ status, mode, oid, path: parts[i + 1] });
  }
  return out;
}

/** True for a valid insights record that `to` adds over `from`: a record's exact name, a plain 100644 file, absent at
 * `from`, at most CAP bytes (sized before it is read), and a record land --verify takes. */
function addedRecord(dir, from, { status, mode, oid, path }) {
  if (!INSIGHTS.test(path) || status !== "A" || mode !== "100644") return false;
  if (run(dir, ["ls-tree", "-z", from, "--", path]) !== "") return false;
  if (Number(run(dir, ["cat-file", "-s", oid]).trim()) > CAP) return false;
  return recordProblem(path, run(dir, ["cat-file", "blob", oid], "buffer")) === null;
}

/** "records" for a one-parent commit that only adds valid records; "merge" for a clean catch-up merge (#1349's proof):
 * the second parent is on main and not already in the first, and git's clean merge of the two is exactly its tree.
 * Anything else, a root or an octopus included: null. */
function kind(dir, sha, main) {
  const parents = run(dir, ["rev-list", "--parents", "-n", "1", sha]).trim().split(" ").slice(1);
  if (parents.length === 1) {
    const changed = changes(dir, parents[0], sha);
    return changed.length > 0 && changed.every((c) => addedRecord(dir, parents[0], c)) ? "records" : null;
  }
  if (parents.length !== 2) return null;
  const [first, second] = parents;
  if (!ancestor(dir, second, main) || ancestor(dir, second, first)) return null;
  // In the fresh repository, with no attributes and no merge driver; a conflict exits 1, which throws and proves nothing.
  const merged = run(dir, ["merge-tree", "--write-tree", first, second]).split("\n")[0];
  return merged === run(dir, ["rev-parse", `${sha}^{tree}`]).trim() ? "merge" : null;
}

/** The proof, read only from `repo`, the fresh copy. */
function provedIn(repo, main, head) {
  if (run(repo, ["rev-parse", "--is-shallow-repository"]).trim() !== "false") return false;
  if ([main, head].some((sha) => run(repo, ["cat-file", "-t", sha]).trim() !== "commit")) return false;
  // Point 2's one merge base: a criss-cross history has more than one, and its three-dot diff can list code.
  if (run(repo, ["merge-base", "--all", main, head]).split("\n").filter(Boolean).length !== 1) return false;
  // Every commit the head has that main lacks: a stale main ref leaves main's own newer commits in this list, and they
  // change code, so the head fails rather than passes.
  const commits = run(repo, ["rev-list", `--max-count=${MAX_COMMITS + 1}`, head, `^${main}`]).split("\n").filter(Boolean);
  if (!commits.length || commits.length > MAX_COMMITS) return false;
  const kinds = commits.map((sha) => kind(repo, sha, main));
  return kinds.includes("records") && kinds.every(Boolean);
}

/** The verifier's checkout gives only whether it is shallow, its main ref, its git dir and, through the fetch, objects
 * that are re-hashed. Everything else is read from the fresh copy, removed whatever happens. */
function proved(dir, head) {
  // A shallow checkout fails closed, as in round 3: its cut history proves nothing, and the fix is to unshallow it.
  if (!SHA.test(head) || run(dir, ["rev-parse", "--is-shallow-repository"]).trim() !== "false") return false;
  const main = mainRef(dir);
  if (!main) return false;
  const temp = mkdtempSync(join(tmpdir(), "onrails-records-only-"));
  try {
    return provedIn(fresh(temp, dir, main, head), main, head);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** True only when every commit the head has that refs/remotes/origin/main lacks adds valid insights records and
 * nothing else against its single parent, or is a clean catch-up merge of main, and at least one adds a record. Read
 * from a fresh copy of the two commits, never from the verifier's checkout itself (#2045, round 4). */
export function recordsOnly(dir, head) {
  try {
    return proved(dir, head);
  } catch {
    return false; // A git error (no main ref, a failed fetch, a missing object, a conflict) proves nothing.
  }
}
