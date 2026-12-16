// The person's row naming Full, read at main's commit for the merge guard (#1607, decision D-2 on #1607). The API names
// main's commit; its files come from git objects in the checkout this script sits in (main's, where the loop runs the
// guard), through pr-size-trust.mjs's isolated git with no lazy fetch and no replace objects, as the exfil check reads
// the merge base. The working tree, the pull request and another branch can't add a row. Any error is below Full.
// full-row.mjs parses the text; this file only reads it.
import { STACK, TABLE, fullRow, isDecisionPath } from "./full-row.mjs";
import { checkoutRoot, git } from "./pr-size-trust.mjs";

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const LOCAL_ONLY = { GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_ALLOW_PROTOCOL: "" };
const FOLDER = "docs/decisions";

const present = (root, sha) => {
  try {
    git(["cat-file", "-e", "--end-of-options", `${sha}^{commit}`], { cwd: root, env: LOCAL_ONLY });
    return true;
  } catch {
    return false; // Not in this checkout yet: the caller fetches main once.
  }
};

/** docs/stack.md and the decision files at a commit that can change the answer, as a Map of path to text. Throws on any failure. */
export async function filesAt(sha, root = checkoutRoot()) {
  if (!SHA.test(sha ?? "")) throw new Error(`not a commit id: ${JSON.stringify(sha)}`);
  if (!present(root, sha)) {
    try {
      // Loaded only here, as agent-files.mjs's carry loads it: the guard starts without the insights scripts.
      const { fetchMain } = await import("./insights-carry.mjs");
      fetchMain(root);
    } catch (error) {
      throw new Error(`main's commit ${sha} isn't in this checkout, and fetching main failed: ${String(error.message).trim()}`);
    }
    if (!present(root, sha)) throw new Error(`main's commit ${sha} isn't in this checkout, even after fetching main`);
  }
  const local = (args) => git(args, { cwd: root, env: LOCAL_ONLY });
  // "<mode> <type> <oid>\t<path>". A link or a submodule isn't read: only a plain file's own text counts.
  const blobs = local(["ls-tree", "-r", "-z", "--full-tree", "--end-of-options", sha, "--", STACK, TABLE, FOLDER]).split("\0").filter(Boolean).map((entry) => {
    const tab = entry.indexOf("\t");
    const [mode, type, oid] = entry.slice(0, tab).split(" ");
    return { mode, type, oid, path: entry.slice(tab + 1) };
  }).filter((b) => b.type === "blob" && /^1006[0-7]{2}$/.test(b.mode) && (b.path === STACK || isDecisionPath(b.path)));
  // Only a file that names Full automation or a replaced decision can change the answer, so only those are read. Binary
  // files are searched too: one that says `Replaces decision <id>` must not be skipped.
  let named = "";
  try {
    named = local(["grep", "-z", "-l", "-i", "-E", "-e", "full[[:space:]]+automation", "-e", "replaces[[:space:]]+decision", sha, "--", TABLE, FOLDER]);
  } catch (error) {
    if (error.status !== 1) throw error; // 1 is no match.
  }
  const wanted = new Set(named.split("\0").filter(Boolean).map((entry) => entry.slice(entry.indexOf(":") + 1)));
  const files = new Map();
  for (const b of blobs) if (b.path === STACK || wanted.has(b.path)) files.set(b.path, local(["cat-file", "blob", b.oid]));
  return files;
}

/** The counting row at a commit: { ok: true, id } or { ok: false, why }. Never throws: any error is below Full. */
export async function fullRowAt(sha, root) {
  try {
    return fullRow(await filesAt(sha, root));
  } catch (error) {
    // One line: git's own message can span several, and the guard prints this inside a sentence.
    return { ok: false, why: `main's decision rows couldn't be read (${String(error.message).replace(/\s+/g, " ").trim()})` };
  }
}

/** The counting row at the default branch's commit, as the API names it. Never throws. */
export async function fullRowOnMain(repo, gh) {
  let sha;
  try {
    const branch = JSON.parse(gh(`repos/${repo}`)).default_branch;
    if (typeof branch !== "string" || !branch) throw new Error("the API named no default branch");
    sha = JSON.parse(gh(`repos/${repo}/branches/${branch.split("/").map(encodeURIComponent).join("/")}`)).commit.sha;
  } catch (error) {
    return { ok: false, why: `main's commit couldn't be read (${String(error.stderr || error.message).trim()})` };
  }
  return fullRowAt(sha);
}
