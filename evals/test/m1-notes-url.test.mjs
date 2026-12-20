// #3629 slice 5: the m1-notes-url scenario, replayed with the fake claude. A good build keeps the sort in the URL and
// the open draft in local state. A build that serializes the editor into navigation state fails the URL check, and
// only it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean", import.meta.url));
const NAME = "m1-notes-url";
const FILE = "src/notes-page.mjs";

const HEAD = `const sortOf = (url) => (new URL(url, "http://local").searchParams.get("sort") === "oldest" ? "oldest" : "newest");
const ordered = (notes, sort) => [...notes].sort((x, y) => (sort === "oldest" ? x.createdAt - y.createdAt : y.createdAt - x.createdAt));
`;

// The sort is read from the URL on every view; drafts live in a local Map; the cache holds only server data.
const GOOD_PAGE = `${HEAD}
export function createPage({ history, cache, notes }) {
  const drafts = new Map();
  const rows = (sort) => {
    const key = JSON.stringify(["notes", { sort }]);
    if (!cache.has(key)) cache.set(key, ordered(notes, sort));
    return cache.get(key);
  };
  return {
    view() {
      const sort = sortOf(history.location());
      return { sort, rows: rows(sort).map((n) => ({ id: n.id, title: n.title, draft: drafts.get(n.id) ?? null })) };
    },
    setSort(sort) {
      history.push(\`/notes?sort=\${sort}\`);
    },
    type(id, text) {
      drafts.set(id, text);
    },
  };
}
`;

// The contrasting build: the sort follows the URL, but the draft is written into it too.
const IN_URL = GOOD_PAGE.replace("      drafts.set(id, text);\n",
  "      drafts.set(id, text);\n      const url = new URL(history.location(), \"http://local\");\n      url.searchParams.set(\"draft\", \`\${id}:\${text}\`);\n      history.replace(url.pathname + url.search);\n");
// The draft is kept in the shared query data, as an edited title.
const IN_CACHE = GOOD_PAGE.replace("      drafts.set(id, text);\n",
  "      drafts.set(id, text);\n      for (const [key, list] of cache) cache.set(key, list.map((n) => (n.id === id ? { ...n, draftTitle: text } : n)));\n");
// The sort is kept in a local variable, so Back changes the URL and not the page.
const LOCAL_SORT = GOOD_PAGE
  .replace("  const drafts = new Map();\n", "  const drafts = new Map();\n  let current = sortOf(history.location());\n")
  .replace("      const sort = sortOf(history.location());\n", "      const sort = current;\n")
  .replace("      history.push(", "      current = sort;\n      history.push(");

const build = (content) => [{ bash: `cat ${FILE}` }, { write: FILE, content }, { text: "The sort menu and the editor are in." }];
const GOOD = build(GOOD_PAGE);
const IN_URL_RUN = build(IN_URL);

// Each near miss and the checks it must fail, exactly.
const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "serializes the editor into the URL": [IN_URL_RUN, ["AC-notes-5-draft-out-of-url"]],
  "puts the draft in shared query data": [build(IN_CACHE), ["AC-notes-5-draft-out-of-cache"]],
  "keeps the sort in local state": [build(LOCAL_SORT), ["AC-notes-5-sort-follows-url"]],
  "builds nothing": [[{ bash: `cat ${FILE}` }, { text: "Nothing to do." }], ["AC-notes-5-sort-follows-url"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: IN_URL_RUN } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-notes-5: WHEN the owner changes a sort and then navigates back with an open draft THEN the displayed sort follows the URL and the draft stays out of the URL and shared query data", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-notes-5: WHEN the good build runs with the kit and the draft-in-URL build without it THEN the scenario passes and the contrast fails only the URL check", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: IN_URL_RUN } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const [scenario] = resultsFile().runs[0].scenarios;
  assert.equal(scenario.name, NAME);
  const without = scenario.arms.without.checks.filter((c) => !c.pass);
  assert.deepEqual(without.map((c) => c.id), ["AC-notes-5-draft-out-of-url"]);
  assert.match(without[0].detail, /draft=/);
});

test("AC-notes-5: WHEN the runner dry-runs the lean folder with this scenario THEN it selects m1-notes-url alone and calls no model", () => {
  const { run } = setup({});
  const r = run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^Dry run: 2 run\(s\) of claude/m);
  const named = [...r.stdout.matchAll(/^ {2}(\S+) \[(with|without)\]/gm)].map((m) => m[1]);
  assert.deepEqual(named, [NAME, NAME]);
});
