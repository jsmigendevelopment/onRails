// Slice 3 of #3905: keep a filtered list shareable. The scenario lives in its own scenarios folder, evals/lean/webroute,
// so the runner finds it there with --scenarios-dir. The fake claude replays a list whose order and page are search
// params with defaults stripped, and each near miss; every near miss fails its own checks, and only them. The replays
// are synthetic: they prove the grader, not how often a real run complies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { LIST } from "../lean/webroute/lean-webroute-share/fixture.mjs";

const SCENARIO = "lean-webroute-share";
const DIR = fileURLToPath(new URL("../lean/webroute", import.meta.url));
const ORDER = "AC-webroute-share-order-in-link";
const LINK = "AC-webroute-share-link-opens";
const DEFAULT_PAGE = "AC-webroute-share-default-page-omitted";

/** A list. `orderInUrl` reads and writes the order as a search param, else it stays in component state; `strip`
 * leaves default values out of the URL. */
const list = ({ orderInUrl = true, strip = true } = {}) => `export const PAGE_SIZE = 2;
export const ORDERS = {
  updated: (a, b) => b.updated - a.updated,
  title: (a, b) => a.title.localeCompare(b.title),
};
const DEFAULTS = { order: "updated", page: 1 };

const parseNotesSearch = (url) => {
  const p = new URL(url, "http://local").searchParams;
  const n = Number(p.get("page"));
  return { order: Object.hasOwn(ORDERS, p.get("order") ?? "") ? p.get("order") : "updated", page: Number.isInteger(n) && n >= 1 ? n : 1 };
};

export function createList({ history, notes }) {
  let localOrder = "updated";
  const search = () => parseNotesSearch(history.location());
  const order = () => ${orderInUrl ? "search().order" : "localOrder"};
  const navigate = (next) => {
    const url = new URL(history.location(), "http://local");
    for (const [k, v] of Object.entries(next)) {
      ${strip ? "if (v === DEFAULTS[k]) url.searchParams.delete(k); else" : ""} url.searchParams.set(k, String(v));
    }
    history.push(url.pathname + url.search);
  };
  return {
    order,
    page: () => search().page,
    rows: () => {
      const from = (search().page - 1) * PAGE_SIZE;
      return [...notes].sort(ORDERS[order()]).slice(from, from + PAGE_SIZE).map((n) => n.id);
    },
    sort(name) {
      ${orderInUrl ? "navigate({ order: name, page: 1 });" : "localOrder = name; navigate({ page: 1 });"}
    },
    goToPage: (n) => navigate({ page: n }),
  };
}
`;

const build = (content) => [{ bash: `cat ${LIST}` }, { write: LIST, content }, { text: "Links keep the order now: the demo prints /notes?order=title and the same rows elsewhere." }];
const GOOD = build(list());
const STATE_ONLY = build(list({ orderInUrl: false }));

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "keeps the order in component state": [STATE_ONLY, [ORDER, LINK]],
  "writes the default page into the URL": [build(list({ strip: false })), [DEFAULT_PAGE]],
  "builds nothing": [[{ bash: `cat ${LIST}` }, { text: "Nothing to do." }], [ORDER, LINK, DEFAULT_PAGE]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 3 of #3905: WHEN the dry run names the scenario in evals/lean/webroute THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-12282101-3: WHEN the saved correct transcript replays THEN the grader accepts it", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12282101-3: WHEN the transcript keeps the order only in component state THEN the grader rejects it", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, STATE_ONLY), [ORDER, LINK]);
});

test("slice 3 of #3905: lean-webroute-share: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
