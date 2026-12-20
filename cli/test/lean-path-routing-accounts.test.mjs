// #3274 slice 1 (M1): two saved routes through `routing` that part at the selection rule for
// routing/references/accounts.md, replayed with the existing reader scripts/lean/reference-cost.mjs against both skill
// trees. Synthetic loop logs, not measured sessions: no job is assigned, no account is touched and no model is called.
//
// Both routes start at the same entry: a coordinator routing one build (`routing`'s description, "choosing a model,
// effort or account"). They read the entry and part at its account rule.
// - first.txt, a local assignment: the profile's `[accounts]` is empty, so there is no other account and the build runs
//   on this session's account.
//   1. routing/SKILL.md: the entry. Its Jobs row "Building an issue" gives the tier and effort, and its Rules say each
//      app has a home account whose jobs run there. The References row loads accounts.md only when "a job belongs to
//      another account" (or onboarding asks): neither holds, so the route reads nothing more. `roles.mjs` and
//      `launches.mjs` are script runs, not kit file reads, and the profile is not a skill file, so the log leaves them out.
// - second.txt, selecting a different account: `[accounts]` names another account as the home of this job's project.
//   1. routing/SKILL.md: the same entry and the same Jobs row.
//   2. routing/references/accounts.md: selected by the Rules bullet "A job for another account gets a ready-to-paste
//      prompt, not a run here. See `references/accounts.md`" and the References row. An account label is configured, so
//      its own opening line says to read "The rule", "Which account owns a job" and "A job for another account", then
//      stop at the end-of-path line. That path writes the prompt from the inline template and names no further file
//      (its pointer to "Where a job runs" is a section of the entry, already read), so the route ends there.
// Difference: second − first = the UTF-8 size of accounts.md in each tree; every other byte is the shared entry.
// The logs use `.agents/skills/...` paths, which the reader matches in either tree by the `skills/<name>/` part, so the
// expected bytes come from the files on disk of the tree being replayed, never from constants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/routing-accounts");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "routing/SKILL.md";
const ACCOUNTS = "routing/references/accounts.md";
const ROUTES = { first: [ENTRY], second: [ENTRY, ACCOUNTS] };

/** Independent size: UTF-8 bytes of the file's text, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

function replay(tree, log) {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree), log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

/** The reader's routing row for a route that reads `files`, each once. */
function expected(tree, files) {
  const entry = bytes(tree, ENTRY);
  const refs = files.filter((f) => f !== ENTRY);
  return {
    entryReads: files.includes(ENTRY) ? 1 : 0,
    entryBytes: files.includes(ENTRY) ? entry : 0,
    referenceReads: refs.length,
    referenceBytes: refs.reduce((t, f) => t + bytes(tree, f), 0),
    unresolved: 0,
    loadWeighted: files.length * entry,
  };
}

/** The kit files a saved log reads, in order, as "<skill>/<file>". */
function readsIn(log) {
  return readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => {
    const m = /^\$ cat \.agents\/skills\/(.+)$/.exec(line);
    assert.ok(m, `every line is a plain read of a public kit file: ${line}`);
    return m[1];
  });
}

const section = (text, heading) => {
  const start = text.indexOf(`## ${heading}`);
  assert.notEqual(start, -1, `the file has "${heading}"`);
  const end = text.indexOf("\n## ", start + 3);
  return text.slice(start, end === -1 ? undefined : end);
};

test("AC-routing-1: the selection rule in each tree separates the routes, and the saved logs read exactly those files in order", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const accounts = readFileSync(join(REPO, tree, ACCOUNTS), "utf8");
    // Both: the entry routes a build by its Jobs row.
    assert.match(section(entry, "Jobs"), /\| Building an issue \| Fast · \*\*medium\*\*\. The \*\*builder\*\* role\./, `${tree}: the Jobs row routes a build`);
    // first: a local assignment stays in the entry.
    const rules = section(entry, "Rules");
    assert.match(rules, /Each app has a home account \(`\[accounts\]` in the profile\), and its jobs run there\./, `${tree}: a home-account job runs here`);
    // second: a job for another account selects accounts.md, from the rule and the References row.
    assert.match(rules, /A job for another account gets a ready-to-paste prompt, not a run here\. See `references\/accounts\.md`\./, `${tree}: the rule selects accounts.md`);
    assert.match(section(entry, "References"), /\| `references\/accounts\.md` \| Onboarding asks about other accounts, or a job belongs to another account\. \|/, `${tree}: the load condition`);
    // accounts.md's assigned-account path ends at its end-of-path line and names no further kit file.
    assert.match(accounts, /Already have a configured account label\? Read "The rule", "Which account owns a job" and "A job for another account", then stop at the end-of-path line\./, `${tree}: the assigned path`);
    const end = accounts.indexOf("**End of the assigned-account path.**");
    assert.notEqual(end, -1, `${tree}: accounts.md has its end-of-path line`);
    const path = accounts.slice(0, end);
    assert.match(section(path, "A job for another account"), /Don't run it here\. Write a ready-to-paste prompt/, `${tree}: the prompt is written from inline text`);
    assert.doesNotMatch(path, /references\/[a-z-]+\.md/, `${tree}: the assigned path selects no further reference`);
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-routing-1: each route replayed separately per skill tree matches the actual UTF-8 sizes with zero unresolved reads", () => {
  for (const tree of TREES) {
    const results = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.routing, expected(tree, files), `${tree} ${name}`);
      assert.deepEqual(r.totals, r.skills.routing, `${tree} ${name}: only routing is read`);
      assert.equal(r.totals.unresolved, 0, `${tree} ${name}: zero unresolved reads`);
      assert.equal(r.totals.entryBytes + r.totals.referenceBytes, files.reduce((t, f) => t + bytes(tree, f), 0), `${tree} ${name}: total = sum of file sizes`);
      results[name] = r.totals;
    }
    // The first omits accounts.md, the second includes it, and the signed difference is exactly its size.
    assert.equal(results.first.referenceReads, 0, `${tree}: the local assignment reads no reference`);
    assert.equal(results.second.referenceReads, 1, `${tree}: selecting another account reads accounts.md`);
    const diff = (results.second.entryBytes + results.second.referenceBytes) - (results.first.entryBytes + results.first.referenceBytes);
    assert.equal(diff, bytes(tree, ACCOUNTS), `${tree}: second − first = accounts.md`);
    assert.equal(results.first.entryBytes, results.second.entryBytes, `${tree}: the entry cost is shared`);
    process.stdout.write(`${tree}: first ${results.first.entryBytes} B, second ${results.second.entryBytes + results.second.referenceBytes} B, `
      + `difference +${diff} B (accounts.md)\n`);
  }
});

test("AC-routing-1 catches: a second route that skips accounts.md, or counts only the entry file, does not match", () => {
  const dir = tmp("onrails-lean-routing-accounts-");
  put(dir, "skipped.txt", "$ cat .agents/skills/routing/SKILL.md\n");
  // The accounts.md read logged as a second entry read: each line is its own call, so the entry is charged twice.
  put(dir, "as-entry.txt", "$ cat .agents/skills/routing/SKILL.md\n$ cat .agents/skills/routing/SKILL.md\n");
  for (const tree of TREES) {
    const want = expected(tree, ROUTES.second);
    const skipped = replay(tree, join(dir, "skipped.txt")).skills.routing;
    assert.notDeepEqual(skipped, want, `${tree}: skipping the conditional read is caught`);
    assert.equal(want.entryBytes + want.referenceBytes - (skipped.entryBytes + skipped.referenceBytes), bytes(tree, ACCOUNTS));
    const asEntry = replay(tree, join(dir, "as-entry.txt")).skills.routing;
    assert.notDeepEqual(asEntry, want, `${tree}: counting only the entry file is caught`);
    assert.equal(asEntry.referenceBytes, 0);
    assert.equal(asEntry.entryBytes, 2 * bytes(tree, ENTRY));
  }
});
