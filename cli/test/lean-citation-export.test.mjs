// #3057 slice 1: scripts/lean/citation-export.mjs joins saved REST pull requests to their saved file lists and counts
// rule 4 citations with citation-days.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { citationExport } from "../../scripts/lean/citation-export.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/citation-export.mjs", import.meta.url));

// Synthetic accounts, repository, ids and SHAs only. Cites are built at run time, so decision-ids.test.mjs's scan for
// cites of unknown decisions doesn't read these fixtures as the kit citing them.
const OWNER = "acme";
const TRUST = { owner: OWNER, accounts: [] };
const REPO = "acme/app";
const CUT = "2030-01-10T12:00:00Z";
const cite = (id) => `decision ${id}`;
const sha = (c) => c.repeat(40);
const decision = (id) => `docs/decisions/${id}.md`;

// A saved `gh api repos/acme/app/pulls/N`. `verified` adds the unedited edit data edit-data.mjs saves for a body.
function pull(number, { head = sha("a"), merged = "2030-01-10T15:30:00Z", body = "", login = OWNER, verified = true } = {}) {
  return {
    number, user: { login, type: "User" }, body, merged_at: merged, head: { sha: head }, base: { repo: { full_name: REPO } },
    ...(verified ? { editor: null, lastEditedAt: null } : { created_at: "2030-01-10T10:00:00Z", updated_at: "2030-01-10T15:30:00Z" }),
  };
}
const files = (number, head, paths, repository = REPO) => ({ repository, number, head, files: paths.map((filename) => ({ filename, status: "added" })) });

// The example: #1 is merged the day after the cut, changes two decision files, and its verified body cites one. #2,
// the day before, cites its decision but its body can't be verified, so it is withheld.
const EXAMPLE = {
  cut: CUT,
  pulls: [
    pull(1, { body: `Adds ${cite("9101-1")}.\n\nCloses #9101` }),
    pull(2, { head: sha("b"), merged: "2030-01-09T20:00:00Z", body: `Adds ${cite("9102-1")}.`, verified: false }),
  ],
  files: [files(1, sha("a"), [decision("9101-1"), decision("9101-2"), "scripts/x.mjs"]), files(2, sha("b"), [decision("9102-1")])],
};

// A checkout whose origin names OWNER, so the command line's checkoutTrust approves OWNER and no one else.
function checkout() {
  const dir = tmp("onrails-citation-export-");
  const env = safeEnv({ HOME: dir, ONRAILS_TRUSTED_ACCOUNTS: "", GIT_CONFIG_GLOBAL: join(dir, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" });
  for (const args of [["init", "-q"], ["remote", "add", "origin", `https://github.com/${REPO}.git`]]) {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", env });
    assert.equal(r.status, 0, r.stderr);
  }
  return { dir, env };
}

function run(input, args = []) {
  const { dir, env } = checkout();
  const file = join(dir, "export.json");
  writeFileSync(file, typeof input === "string" ? input : JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...args, file], { cwd: dir, encoding: "utf8", env });
}

test("AC-1913071-1: two changed decision files with one cited in the verified body give one matching and one missing", () => {
  const result = citationExport(EXAMPLE, TRUST);
  assert.deepEqual(result.unavailable, { count: 0, untrusted: 0, unmerged: 0, unjoined: 0 });
  assert.deepEqual(result.bodies, { verified: 1, withheld: 1 });
  assert.deepEqual(result.days.after, { merges: 1, skipped: 0, citations: { eligible: 1, matching: 1, missing: 1, unknown: 0 } });
  // Withheld body text is unknown, never matching or missing, even though the saved text cites its decision.
  assert.deepEqual(result.days.before, { merges: 1, skipped: 0, citations: { eligible: 1, matching: 0, missing: 0, unknown: 1 } });
  assert.equal(result.outside, 0);

  const res = run(EXAMPLE);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /saved pull requests: 2, 2 joined to their files; 0 unavailable/);
  assert.match(res.stdout, /bodies: 1 verified, 1 withheld/);
  assert.match(res.stdout, /after: 1 merges, 0 changed no decision file; 1 eligible PRs: 1 matching, 1 missing, 0 unknown citations/);
  assert.match(res.stdout, /before: 1 merges, 0 changed no decision file; 1 eligible PRs: 0 matching, 0 missing, 1 unknown citations/);
});

test("AC-1913071-1: the join needs the same repository, number and head; the merge day comes from merged_at", () => {
  const result = citationExport({
    cut: CUT,
    pulls: [pull(1, { merged: "2030-01-10T11:59:59Z", body: `Adds ${cite("9101-1")}.` })],
    // Another repository's #1 and this #1's older head are never joined; the repository's case doesn't matter.
    files: [files(1, sha("c"), [decision("9101-2")]), files(1, sha("a"), [decision("9101-3")], "other/app"), files(1, sha("a").toUpperCase(), [decision("9101-1")], "Acme/App")],
  }, TRUST);
  assert.deepEqual(result.days.before, { merges: 1, skipped: 0, citations: { eligible: 1, matching: 1, missing: 0, unknown: 0 } });
  assert.deepEqual(result.days.after, { merges: 0, skipped: 0, citations: "unmeasured" });
});

test("AC-1913071-2: a pull request missing its file list, merge or trusted author is unavailable and out of the denominator", () => {
  const missing = {
    cut: CUT,
    pulls: [
      ...EXAMPLE.pulls,
      pull(3, { head: sha("d"), body: cite("9103-1") }), // its files were saved for an older head only
      pull(4, { head: sha("e"), merged: null, body: cite("9104-1") }),
      pull(5, { head: sha("f"), body: cite("9105-1"), login: "stranger" }),
    ],
    files: [...EXAMPLE.files, files(3, sha("c"), [decision("9103-1")]), files(4, sha("e"), [decision("9104-1")]), files(5, sha("f"), [decision("9105-1")])],
  };
  const result = citationExport(missing, TRUST);
  assert.equal(result.pulls, 5);
  assert.deepEqual(result.unavailable, { count: 3, untrusted: 1, unmerged: 1, unjoined: 1 });
  // The counts are exactly the example's: no unavailable pull request is credited, missed or counted unknown.
  assert.deepEqual(result.days, citationExport(EXAMPLE, TRUST).days);

  // With the only after-day pull request's file list absent, that day is unavailable, never a measured zero.
  const alone = citationExport({ cut: CUT, pulls: [EXAMPLE.pulls[0]], files: [] }, TRUST);
  assert.deepEqual(alone.unavailable, { count: 1, untrusted: 0, unmerged: 0, unjoined: 1 });
  assert.deepEqual(alone.days.after, { merges: 0, skipped: 0, citations: "unmeasured" });

  const res = run(missing);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /saved pull requests: 5, 2 joined to their files; 3 unavailable \(1 untrusted, 1 unmerged, 1 with no file list for their head\)/);
});

test("the command line trusts only the checkout's owner, never the input", () => {
  const res = run({ ...EXAMPLE, owner: "stranger", pulls: EXAMPLE.pulls.map((p) => ({ ...p, user: { login: "stranger", type: "User" } })) }, ["--json"]);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout).unavailable, { count: 2, untrusted: 2, unmerged: 0, unjoined: 0 });
});

test("the report holds counts only, never repositories, numbers, SHAs, paths or body text", () => {
  const res = run(EXAMPLE, ["--json"]);
  assert.equal(res.status, 0, res.stderr);
  for (const text of ["acme", "9101", "9102", "aaaa", "docs/decisions", "scripts/x", "Closes"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
});

test("bad input fails with exit 2 and names the field, not the value", () => {
  for (const [input, field] of [
    [{ pulls: [], files: [] }, /cut/],
    [{ cut: "2030-01-10 12:00", pulls: [], files: [] }, /cut/],
    [{ cut: CUT, files: [] }, /pulls/],
    [{ cut: CUT, pulls: [] }, /files/],
    [{ cut: CUT, pulls: [pull(1, { merged: "secret-time" })], files: [files(1, sha("a"), [])] }, /pulls\[0\]\.merged_at/],
    [{ cut: CUT, pulls: [pull(1), pull(1)], files: [] }, /pulls\[1\]/],
    [{ cut: CUT, pulls: [], files: [{ repository: "secret", number: 1, head: sha("a"), files: [] }] }, /files\[0\]\.repository/],
    [{ cut: CUT, pulls: [], files: [{ repository: REPO, number: 1, head: "secret", files: [] }] }, /files\[0\]\.head/],
    [{ cut: CUT, pulls: [], files: [{ repository: REPO, number: 1, head: sha("a"), files: ["secret-path"] }] }, /files\[0\]\.files\[0\]\.filename/],
    [{ cut: CUT, pulls: [], files: [files(1, sha("a"), []), files(1, sha("a"), [])] }, /files\[1\]/],
  ]) {
    const res = run(input);
    assert.equal(res.status, 2, JSON.stringify(input));
    assert.match(res.stderr, field);
    assert.ok(!/secret/.test(res.stderr), res.stderr);
  }
  assert.equal(run("{not json").status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() }).status, 2);
});
