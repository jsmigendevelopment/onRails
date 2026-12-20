// #3057 slice 2: scripts/lean/scope-export.mjs joins saved REST pull requests to their saved file lists and to the
// issue snapshot saved at pickup, then compares rule 6 by day with scope-days.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { scopeExport } from "../../scripts/lean/scope-export.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/scope-export.mjs", import.meta.url));

// Synthetic accounts, repository, ids and SHAs only.
const OWNER = "acme";
const TRUST = { owner: OWNER, accounts: [] };
const REPO = "acme/app";
const CUT = "2030-01-10T12:00:00Z";
const OBSERVED = { start: "2030-01-09T12:00:00Z", end: "2030-01-11T12:00:00Z" };
const sha = (c) => c.repeat(40);

// A saved `gh api repos/acme/app/pulls/N`.
function pull(number, { head = sha("a"), merged = "2030-01-10T15:30:00Z", login = OWNER } = {}) {
  return { number, user: { login, type: "User" }, body: "", merged_at: merged, head: { sha: head }, base: { repo: { full_name: REPO } } };
}
// A saved `gh api repos/acme/app/issues/N` at pickup. `verified` adds the unedited edit data edit-data.mjs saves.
function issue(number, { modules = "src/cart", login = OWNER, verified = true, repository = REPO } = {}) {
  const body = `## Goal\n\nA change.\n\n${modules === null ? "" : `**Modules:** ${modules}\n`}**Lane:** normal\n`;
  return {
    number, user: { login, type: "User" }, body, repository_url: `https://api.github.com/repos/${repository}`,
    ...(verified ? { editor: null, lastEditedAt: null } : { created_at: "2030-01-08T10:00:00Z", updated_at: "2030-01-09T15:30:00Z" }),
  };
}
const files = (number, head, paths, repository = REPO) => ({ repository, number, head, files: paths.map((filename) => ({ filename, status: "modified" })) });
const link = (pr, iss, repository = REPO) => ({ repository, pull: pr, issue: iss });

// The example: #1, merged the day after the cut, is linked to #11, whose Modules field allows src/cart, and its saved
// files for that head include src/cartoon/a.ts: one change outside. #2, the day before, stays inside #12's src/cart.
// #3, the day after, has no linked issue, so its pickup scope stays unknown.
const EXAMPLE = {
  cut: CUT,
  observed: OBSERVED,
  pulls: [pull(1), pull(2, { head: sha("b"), merged: "2030-01-09T20:00:00Z" }), pull(3, { head: sha("c") })],
  files: [
    files(1, sha("a"), ["src/cart/item.ts", "src/cartoon/a.ts"]),
    files(2, sha("b"), ["src/cart/total.ts"]),
    files(3, sha("c"), ["src/api/a.ts"]),
  ],
  issues: [issue(11), issue(12)],
  links: [link(1, 11), link(2, 12)],
};

// A checkout whose origin names OWNER, so the command line's checkoutTrust approves OWNER and no one else.
function checkout() {
  const dir = tmp("onrails-scope-export-");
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

test("AC-1913072-1: a linked issue allowing src/cart and a saved src/cartoon file give one outside change", () => {
  const result = scopeExport(EXAMPLE, TRUST);
  assert.deepEqual(result.unavailable, { count: 0, untrusted: 0, unmerged: 0, unjoined: 0 });
  assert.deepEqual(result.scopes, { declared: 2, unlinked: 1, unsaved: 0, untrusted: 0, withheld: 0, undeclared: 0 });
  assert.deepEqual(result.windows.after, { changes: 2, in: 0, out: 1, unknown: 1, outsideFiles: 1, inRate: 0 });
  assert.deepEqual(result.windows.before, { changes: 1, in: 1, out: 0, unknown: 0, outsideFiles: 0, inRate: 1 });
  assert.equal(result.outsideDays, 0);
  assert.deepEqual(result.difference, { inRate: -1 });

  const res = run(EXAMPLE);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /saved pull requests: 3, 3 joined to their files; 0 unavailable/);
  assert.match(res.stdout, /pickup scope: 2 declared; unknown for 1 unlinked, 0 with no saved issue, 0 untrusted, 0 withheld, 0 with no Modules field/);
  assert.match(res.stdout, /after: 2 changes, 0 in scope, 1 out of scope \(1 files\), 1 unknown; 0% in scope/);
  assert.match(res.stdout, /before: 1 changes, 1 in scope, 0 out of scope \(0 files\), 0 unknown; 100% in scope/);
});

test("AC-1913072-1: the original Modules field is passed on as written; the join needs the exact head", () => {
  const result = scopeExport({
    cut: CUT,
    observed: OBSERVED,
    pulls: [pull(1)],
    // The older head's list (all inside) and another repository's #1 are never joined; the repository's case doesn't matter.
    files: [files(1, sha("c"), ["src/cart/a.ts"]), files(1, sha("a"), ["src/cart/a.ts"], "other/app"), files(1, sha("a").toUpperCase(), ["src/ui/b.ts", "src/api/c.ts"], "Acme/App")],
    // A Modules field with code marks and a note in brackets, read back by module-scope.mjs exactly as for an issue.
    issues: [issue(11, { modules: "`src/ui`, src/api (the client)" }), issue(11, { modules: "src/cart", repository: "other/app" })],
    links: [link(1, 11)],
  }, TRUST);
  assert.deepEqual(result.windows.after, { changes: 1, in: 1, out: 0, unknown: 0, outsideFiles: 0, inRate: 1 });
});

test("AC-1913072-2: a pull request missing its file list, merge or trusted author is unavailable and out of the denominator", () => {
  const missing = {
    ...EXAMPLE,
    pulls: [
      ...EXAMPLE.pulls,
      pull(4, { head: sha("d") }), // its files were saved for an older head only
      pull(5, { head: sha("e"), merged: null }),
      pull(6, { head: sha("f"), login: "stranger" }),
    ],
    files: [...EXAMPLE.files, files(4, sha("0"), ["src/ui/x.ts"]), files(5, sha("e"), ["src/ui/x.ts"]), files(6, sha("f"), ["src/ui/x.ts"])],
    issues: [...EXAMPLE.issues, issue(14), issue(15), issue(16)],
    links: [...EXAMPLE.links, link(4, 14), link(5, 15), link(6, 16)],
  };
  const result = scopeExport(missing, TRUST);
  assert.equal(result.pulls, 6);
  assert.deepEqual(result.unavailable, { count: 3, untrusted: 1, unmerged: 1, unjoined: 1 });
  // The counts are exactly the example's: no unavailable pull request is counted in, out or unknown.
  assert.deepEqual(result.windows, scopeExport(EXAMPLE, TRUST).windows);
  assert.deepEqual(result.scopes, scopeExport(EXAMPLE, TRUST).scopes);

  const res = run(missing);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /saved pull requests: 6, 3 joined to their files; 3 unavailable \(1 untrusted, 1 unmerged, 1 with no file list for their head\)/);
});

test("AC-1913072-2: missing pickup scope stays unknown and outside the in-scope rate", () => {
  // Each after-day pull reaches its files, but its pickup scope can't be read, so none is credited in or out.
  const unknown = {
    cut: CUT,
    observed: OBSERVED,
    pulls: [1, 2, 3, 4, 5].map((n) => pull(n, { head: sha(String(n)) })),
    files: [1, 2, 3, 4, 5].map((n) => files(n, sha(String(n)), ["src/cartoon/a.ts"])),
    issues: [issue(12, { login: "stranger" }), issue(13, { verified: false }), issue(14, { modules: null }), issue(15, { modules: "" })],
    links: [link(1, 11), link(2, 12), link(3, 13), link(4, 14), link(5, 15)],
  };
  const result = scopeExport(unknown, TRUST);
  assert.deepEqual(result.unavailable, { count: 0, untrusted: 0, unmerged: 0, unjoined: 0 });
  assert.deepEqual(result.scopes, { declared: 0, unlinked: 0, unsaved: 1, untrusted: 1, withheld: 1, undeclared: 2 });
  assert.deepEqual(result.windows.after, { changes: 5, in: 0, out: 0, unknown: 5, outsideFiles: 0, inRate: null });
  assert.deepEqual(result.difference, { inRate: null });

  // Without an observation span covering a day, that day is unmeasured, never a zero.
  const unobserved = scopeExport({ ...EXAMPLE, observed: { start: CUT, end: OBSERVED.end } }, TRUST);
  assert.deepEqual(unobserved.windows.before, { unmeasured: true });
  assert.deepEqual(unobserved.difference, { inRate: null });
  assert.deepEqual(scopeExport({ ...EXAMPLE, observed: undefined }, TRUST).windows, { before: { unmeasured: true }, after: { unmeasured: true } });
});

test("the command line trusts only the checkout's owner, never the input", () => {
  const res = run({ ...EXAMPLE, owner: "stranger", pulls: EXAMPLE.pulls.map((p) => ({ ...p, user: { login: "stranger", type: "User" } })) }, ["--json"]);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout).unavailable, { count: 3, untrusted: 3, unmerged: 0, unjoined: 0 });
});

test("the report holds counts only, never repositories, numbers, SHAs, paths or issue text", () => {
  for (const args of [[], ["--json"]]) {
    const res = run(EXAMPLE, args);
    assert.equal(res.status, 0, res.stderr);
    for (const text of ["acme", "aaaa", "src/", "cartoon", "Goal"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
  }
});

test("bad input fails with exit 2 and names the field, not the value", () => {
  const base = { cut: CUT, observed: OBSERVED, pulls: [], files: [], issues: [], links: [] };
  for (const [input, field] of [
    [{ ...base, cut: undefined }, /cut/],
    [{ ...base, cut: "2030-01-10 12:00" }, /cut/],
    [{ ...base, pulls: undefined }, /pulls/],
    [{ ...base, files: undefined }, /files/],
    [{ ...base, issues: undefined }, /issues/],
    [{ ...base, links: undefined }, /links/],
    [{ ...base, observed: { start: "secret", end: OBSERVED.end } }, /observed\.start/],
    [{ ...base, pulls: [pull(1, { merged: "secret-time" })], files: [files(1, sha("a"), [])] }, /pulls\[0\]\.merged_at/],
    [{ ...base, pulls: [pull(1), pull(1)] }, /pulls\[1\]/],
    [{ ...base, files: [{ repository: "secret", number: 1, head: sha("a"), files: [] }] }, /files\[0\]\.repository/],
    [{ ...base, files: [{ repository: REPO, number: 1, head: "secret", files: [] }] }, /files\[0\]\.head/],
    [{ ...base, files: [files(1, sha("a"), []), files(1, sha("a"), [])] }, /files\[1\]/],
    [{ ...base, issues: [{ ...issue(11), repository_url: "secret" }] }, /issues\[0\]\.repository_url/],
    [{ ...base, issues: [issue(11), issue(11)] }, /issues\[1\]/],
    [{ ...base, links: [{ repository: REPO, pull: 1, issue: "secret" }] }, /links\[0\]\.issue/],
    [{ ...base, links: [link(1, 11), link(1, 12)] }, /links\[1\]/],
  ]) {
    const res = run(input);
    assert.equal(res.status, 2, JSON.stringify(input));
    assert.match(res.stderr, field);
    assert.ok(!/secret/.test(res.stderr), res.stderr);
  }
  assert.equal(run("{not json").status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() }).status, 2);
});
