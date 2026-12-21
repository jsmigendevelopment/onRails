// The /retro collector (#3142): pull requests and issues read page by page until GitHub has no next page, kept once per
// repository and number, and a nonzero exit naming the source whenever a page can't be read or followed. A fake gh
// returns `gh api --include` text per path, so the real status, Link header and row checks run, with no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv, tmp } from "./helpers.mjs";
import { main } from "../../.agents/skills/retro/scripts/retro-collect.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const GATHER = join(REPO, ".agents/skills/retro/scripts/retro-gather.mjs");
const NOW = "2026-11-29T00:00:00Z";
const IN = "2026-11-28T12:00:00Z"; // inside the one-day window
const OLD = "2026-11-01T12:00:00Z"; // before it
const PULLS = "repos/o/r/pulls?state=all&sort=updated&direction=desc&per_page=100";
const SINCE = `repos/o/r/issues?state=all&since=${encodeURIComponent("2026-11-28T00:00:00.000Z")}&per_page=100`;
const HUMAN = "repos/o/r/issues?state=open&labels=needs-human&per_page=100";
const ARGS = (kind) => ["--kind", kind, "--since", "1d", "--now", NOW, "--repo", "o/r"];

const user = { login: "owner", id: 1, type: "User" };
const pr = (n, { created = IN, merged = IN, closed = merged } = {}) => ({ number: n, node_id: `PR_${n}`, title: `PR ${n}`, user,
  created_at: created, updated_at: closed ?? created, closed_at: closed, merged_at: merged, head: { ref: `feat/${n}-x` }, base: { repo: { full_name: "o/r" } } });
const issue = (n, { created = IN, state = "open", labels = [] } = {}) => ({ number: n, node_id: `I_${n}`, title: `Issue ${n}`, user,
  created_at: created, updated_at: created, closed_at: state === "closed" ? IN : null, state, labels: labels.map((name) => ({ name })),
  repository_url: "https://api.github.com/repos/o/r" });

const url = (path, page) => `https://api.github.com/${path}&page=${page}`;
const at = (path, page) => (page === 1 ? path : `${path}&page=${page}`);
const response = (rows, link) => `HTTP/2.0 200 OK\r\nContent-Type: application/json\r\n${link ? `Link: ${link}\r\n` : ""}\r\n${typeof rows === "string" ? rows : JSON.stringify(rows)}`;

/** Fake pages for `path`: each a list of rows, linked by next links; `links` overrides a page's Link header. */
function pages(path, list, links = {}) {
  return Object.fromEntries(list.map((rows, k) => {
    const next = k + 1 < list.length ? `<${url(path, k + 2)}>; rel="next", <${url(path, list.length)}>; rel="last"` : `<${url(path, 1)}>; rel="first"`;
    return [at(path, k + 1), response(rows, k + 1 in links ? links[k + 1] : next)];
  }));
}

/** Runs the collector against fake pages. Returns its exit code, its JSON rows, what it warned, and the paths it asked for. */
function collectWith(kind, served) {
  const asked = [];
  let out = "", err = "";
  const fetchPage = (host, path) => {
    asked.push(path);
    if (!(path in served)) throw new Error("gh: HTTP 502");
    return served[path];
  };
  const code = main(ARGS(kind), { fetchPage, write: (t) => { out += t; }, warn: (t) => { err += t; } });
  return { code, rows: out ? JSON.parse(out) : null, out, err, asked };
}

/** The gatherer's printout for collected lists, after the edit data edit-data.mjs would add (unedited). */
function gatherPrint(prs, issues) {
  const dir = tmp("onrails-retro-3142-");
  spawnSync("git", ["init", "-q"], { cwd: dir });
  const unedited = (rows) => JSON.stringify(rows.map((r) => ({ ...r, editor: null, lastEditedAt: null })));
  writeFileSync(join(dir, "prs.json"), unedited(prs));
  writeFileSync(join(dir, "issues.json"), unedited(issues));
  const run = spawnSync(process.execPath, [GATHER, "--scope", "window", "--since", "1d", "--now", NOW, "--prs", join(dir, "prs.json"), "--issues", join(dir, "issues.json"), "--dir", dir, "--fetch-failed"],
    { encoding: "utf8", env: safeEnv({ ONRAILS_TRUSTED_ACCOUNTS: "owner" }) });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
}

/** 201 merges in the window and one older pull request closed unmerged in it, over three pages; page 2 repeats page 1's last row. */
function busyPulls() {
  const merged = Array.from({ length: 201 }, (_, k) => pr(1000 - k));
  const dropped = pr(5, { created: OLD, merged: null, closed: IN });
  const rows = [...merged, dropped];
  return pages(PULLS, [rows.slice(0, 100), [rows[99], ...rows.slice(100, 199)], rows.slice(199)]);
}

/** 201 issues updated in the window, one of them a pull request, and an old open needs-human issue only the second source holds. */
function busyIssues() {
  const recent = Array.from({ length: 201 }, (_, k) => issue(3000 - k));
  recent[150] = { ...recent[150], pull_request: { url: "https://api.github.com/repos/o/r/pulls/2850" } };
  const asked = issue(7, { created: OLD, labels: ["needs-human"] });
  return { ...pages(SINCE, [recent.slice(0, 100), recent.slice(100, 200), recent.slice(200)]), ...pages(HUMAN, [[asked]]) };
}

test("AC-3142-1: WHEN the fixture spans multiple pages and repeats a boundary item THEN the report counts 201 distinct merges and one unmerged closure", () => {
  const prs = collectWith("prs", busyPulls());
  assert.equal(prs.code, 0, prs.err);
  assert.equal(prs.asked.length, 3);
  assert.equal(prs.rows.length, 202);
  assert.equal(new Set(prs.rows.map((r) => r.number)).size, 202);
  const issues = collectWith("issues", busyIssues());
  assert.equal(issues.code, 0, issues.err);
  const text = gatherPrint(prs.rows, issues.rows);
  assert.match(text, /^merged pull requests: 201\b/m);
  assert.match(text, /closed without merging: 1 \[prs file\]$/m);
});

test("AC-3142-2: WHEN an open human decision predates the window and falls beyond row 200 THEN the outstanding count includes it", () => {
  const issues = collectWith("issues", busyIssues());
  assert.equal(issues.code, 0, issues.err);
  assert.deepEqual(issues.asked, [SINCE, at(SINCE, 2), at(SINCE, 3), HUMAN]);
  assert.equal(issues.rows.length, 201); // 200 issues in the window (the pull request row dropped) and the old decision
  assert.ok(issues.rows.some((r) => r.number === 7 && r.state === "OPEN"));
  assert.ok(!issues.rows.some((r) => r.number === 2850));
  assert.match(gatherPrint(collectWith("prs", busyPulls()).rows, issues.rows), /^needs-human: 0 opened, 0 closed, 1 open now \[issues file\]$/m);
});

test("AC-3142-3: WHEN a page is missing, invalid or repeats its continuation cursor THEN collection exits nonzero and identifies the incomplete source", () => {
  const full = busyPulls();
  const { [at(PULLS, 3)]: _, ...missing } = full;
  const invalid = { ...full, [at(PULLS, 2)]: response("{not json", `<${url(PULLS, 3)}>; rel="next"`) };
  const notList = { ...full, [at(PULLS, 2)]: response({ message: "oops" }) };
  const failed = { ...full, [at(PULLS, 2)]: "HTTP/2.0 500 Internal Server Error\r\n\r\n{}" };
  const loop = { ...full, [at(PULLS, 2)]: response(JSON.parse(full[at(PULLS, 1)].split("\r\n\r\n")[1]), `<${url(PULLS, 2)}>; rel="next"`) };
  for (const [name, served, page] of [["missing", missing, 3], ["invalid", invalid, 2], ["not a list", notList, 2], ["server error", failed, 2], ["repeated cursor", loop, 2]]) {
    const got = collectWith("prs", served);
    assert.equal(got.code, 1, name);
    assert.equal(got.out, "", `${name}: nothing printed`);
    assert.match(got.err, new RegExp(`^incomplete: pull requests updated since 2026-11-28T00:00:00\\.000Z \\(repos/o/r/pulls\\), page ${page}:`), name);
  }
  const { [HUMAN]: __, ...noHuman } = busyIssues();
  const issues = collectWith("issues", noHuman);
  assert.equal(issues.code, 1);
  assert.match(issues.err, /^incomplete: open needs-human issues \(repos\/o\/r\/issues\), page 1:/);
});

test("AC-3142-4: WHEN a complete result contains exactly 200 rows THEN collection succeeds without assuming another page exists", () => {
  const rows = Array.from({ length: 200 }, (_, k) => pr(500 - k));
  const got = collectWith("prs", pages(PULLS, [rows.slice(0, 100), rows.slice(100)]));
  assert.equal(got.code, 0, got.err);
  assert.equal(got.rows.length, 200);
  assert.deepEqual(got.asked, [PULLS, at(PULLS, 2)]);
});

test("AC-3142-5: WHEN a page has an unknown continuation response or an unrecognized row layout THEN collection fails without claiming a complete count", () => {
  const rows = Array.from({ length: 3 }, (_, k) => pr(50 - k));
  const odd = [
    ["unreadable link", pages(PULLS, [rows], { 1: "next page please" })],
    ["unquoted rel", pages(PULLS, [rows], { 1: `<${url(PULLS, 2)}>; rel=next` })],
    ["other host", pages(PULLS, [rows], { 1: `<https://example.com/${PULLS}&page=2>; rel="next"` })],
    ["other list", pages(PULLS, [rows], { 1: `<https://api.github.com/repos/o/other/pulls?page=2>; rel="next"` })],
    ["no number", pages(PULLS, [[...rows, { ...pr(1), number: undefined }]])],
    ["no merge field", pages(PULLS, [[(({ merged_at, ...r }) => r)(pr(2))]])],
    ["not an object", pages(PULLS, [["#12"]])],
  ];
  for (const [name, served] of odd) {
    const got = collectWith("prs", served);
    assert.equal(got.code, 1, name);
    assert.equal(got.rows, null, `${name}: no list, so no count`);
    assert.match(got.err, /^incomplete: pull requests .*, page 1: /, name);
  }
});

// #3963: GitHub may link page two by the repository's number (repositories/<id>/...). Followed only once the repository
// lookup (repos/o/r) confirms that number; the cursor and query come through as GitHub sent them.
const CURSOR = "after=Y3Vyc29yOnYyOpK5MjAyNi0xMS0yOFQxMjowMDowMFrOAA%3D%3D";
const META = { "repos/o/r": response({ id: 123, full_name: "o/r", node_id: "R_123" }) };
const numeric = (path, { id = 123, host = "api.github.com", list } = {}) => {
  const [p, q] = path.split("?");
  return `https://${host}/repositories/${id}/${list ?? p.replace(/^repos\/o\/r\//, "")}?${q}&${CURSOR}`;
};
const asked2 = (path) => `repositories/123/${path.replace(/^repos\/o\/r\//, "")}&${CURSOR}`;
/** Two pages of `path`: page one links to page two by number (`link` overrides), page two is the last. */
function twoPages(path, first, second, link = numeric(path)) {
  return { [path]: response(first, `<${link}>; rel="next"`), [asked2(path)]: response(second) };
}

test("AC-3963-1: WHEN the verified numeric path names the same list THEN both pages contribute exactly once and the encoded cursor and query parameters are preserved", () => {
  const prs = collectWith("prs", { ...META, ...twoPages(PULLS, [pr(30), pr(29)], [pr(29), pr(28)]) });
  assert.equal(prs.code, 0, prs.err);
  assert.deepEqual(prs.asked, [PULLS, "repos/o/r", asked2(PULLS)]);
  assert.deepEqual(prs.rows.map((r) => r.number), [30, 29, 28]);
  assert.match(prs.asked[2], /\?state=all&sort=updated&direction=desc&per_page=100&after=[^&]*%3D%3D$/);
  const issues = collectWith("issues", { ...META, ...twoPages(SINCE, [issue(40)], [issue(41)]), ...twoPages(HUMAN, [issue(8, { created: OLD, labels: ["needs-human"] })], [issue(9, { created: OLD, labels: ["needs-human"] })]) });
  assert.equal(issues.code, 0, issues.err);
  assert.deepEqual(issues.asked, [SINCE, "repos/o/r", asked2(SINCE), HUMAN, asked2(HUMAN)]); // the repository is looked up once
  assert.deepEqual(issues.rows.map((r) => r.number), [40, 41, 8, 9]);
  assert.ok(issues.asked[2].includes(`since=${encodeURIComponent("2026-11-28T00:00:00.000Z")}`));
});

test("AC-3963-2: WHEN the next link changes repository ID, host or list, or the repository identity cannot be confirmed THEN collection exits nonzero without printing partial counts", () => {
  const { "repos/o/r": _, ...noMeta } = META;
  const cases = [
    ["unrelated ID", META, numeric(PULLS, { id: 456 }), /another repository \(ID 456\)/],
    ["other host", META, numeric(PULLS, { host: "example.com" }), /another host/],
    ["other list", META, numeric(PULLS, { list: "issues" }), /another list/],
    ["sub-list", META, numeric(PULLS, { list: "pulls/1/files" }), /another list/],
    ["failed lookup", noMeta, numeric(PULLS), /can't be confirmed \(gh: HTTP 502\)/],
    ["lookup not found", { "repos/o/r": "HTTP/2.0 404 Not Found\r\n\r\n{}" }, numeric(PULLS), /can't be confirmed \(HTTP 404\)/],
    ["lookup names another repository", { "repos/o/r": response({ id: 123, full_name: "o/other" }) }, numeric(PULLS), /can't be confirmed/],
    ["lookup without an ID", { "repos/o/r": response({ full_name: "o/r" }) }, numeric(PULLS), /can't be confirmed/],
  ];
  for (const [name, meta, link, why] of cases) {
    const got = collectWith("prs", { ...meta, ...twoPages(PULLS, [pr(30)], [pr(29)], link) });
    assert.equal(got.code, 1, name);
    assert.equal(got.out, "", `${name}: nothing printed`);
    assert.match(got.err, /^incomplete: pull requests updated since .*, page 1: /, name);
    assert.match(got.err, why, name);
    assert.ok(!got.asked.some((p) => p.startsWith("repositories/")), `${name}: page two never read`);
  }
  const issues = collectWith("issues", { ...META, ...pages(SINCE, [[issue(40)]]), ...twoPages(HUMAN, [issue(8)], [issue(9)], numeric(HUMAN, { id: 7 })) });
  assert.equal(issues.code, 1);
  assert.equal(issues.out, "");
  assert.match(issues.err, /^incomplete: open needs-human issues \(repos\/o\/r\/issues\), page 1: a continuation link to another repository/);
});

test("AC-3963-3: WHEN a slug-based next link is valid or the last page has no next link THEN the existing complete result is unchanged", () => {
  const rows = Array.from({ length: 200 }, (_, k) => pr(500 - k));
  const slug = collectWith("prs", pages(PULLS, [rows.slice(0, 100), rows.slice(100)]));
  assert.equal(slug.code, 0, slug.err);
  assert.deepEqual(slug.asked, [PULLS, at(PULLS, 2)]); // no repository lookup without a numeric link
  assert.deepEqual(slug.rows.map((r) => r.number), rows.map((r) => r.number));
  const last = collectWith("prs", { [PULLS]: response([pr(3), pr(2)]) });
  assert.equal(last.code, 0, last.err);
  assert.deepEqual(last.asked, [PULLS]);
  assert.deepEqual(last.rows.map((r) => r.number), [3, 2]);
  const loop = collectWith("prs", { ...META, [PULLS]: response([pr(30)], `<${numeric(PULLS)}>; rel="next"`), [asked2(PULLS)]: response([pr(29)], `<${numeric(PULLS)}>; rel="next"`) });
  assert.equal(loop.code, 1, "a numeric link that repeats is still refused");
  assert.match(loop.err, /page 2: the next page repeats a page already read/);
});
