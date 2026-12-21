// Slice 3 of #3671: reopen the selected tab directly. The scenario lives in its own scenarios folder,
// evals/lean/notesurl, so the runner finds it there with --scenarios-dir. The fake claude replays a page that reads its
// tab from the URL's search params, and each near miss; every near miss fails its own checks, and only them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { PAGE } from "../lean/notesurl/lean-notesurl-tab/fixture.mjs";

const SCENARIO = "lean-notesurl-tab";
const DIR = fileURLToPath(new URL("../lean/notesurl", import.meta.url));
const LINK = "AC-notesurl-3-link-opens-archive";
const BAD = "AC-notesurl-3-bad-tab-falls-back";
const CLICK = "AC-notesurl-3-click-archive";
const BACK = "AC-notesurl-3-back-follows-url";

/** A notes page whose tab comes from `tabExpr` (it may use `local`, `fromUrl()` and `rawUrlTab()`), read in render()
 * or once, when the page is made. select() keeps the fixture's behavior: it sets `local` and pushes the tab's link. */
const page = (tabExpr, { once = false } = {}) => `import { TABS, tabHref } from "./notes-tabs.mjs";

const parseNotesSearch = (search) => {
  const tab = search.get("tab");
  return { tab: TABS.includes(tab) ? tab : TABS[0] };
};

export function createNotesPage({ history, notes }) {
  const search = () => new URL(history.location(), "http://local").searchParams;
  const fromUrl = () => parseNotesSearch(search()).tab;
  const rawUrlTab = () => search().get("tab") ?? TABS[0];
  let local = TABS[0];
  ${once ? `local = ${tabExpr};\n  const tabNow = () => local;` : `const tabNow = () => ${tabExpr};`}
  return {
    tabs: () => TABS.map((t) => ({ tab: t, href: tabHref(t), selected: t === tabNow() })),
    select(next) {
      local = next;
      history.push(tabHref(next));
    },
    render() {
      const tab = tabNow();
      const titles = notes.filter((n) => n.archived === (tab === "archive")).map((n) => n.title);
      return { tab, titles };
    },
  };
}
`;

const build = (content) => [{ bash: `cat ${PAGE}` }, { write: PAGE, content }, { text: "The archive tab is in: the demo shows Old trip and Tax 2024." }];
const GOOD = build(page("fromUrl()"));

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  // What AC-notesurl-3 catches: the page always renders the first tab until a click.
  "keeps the tab in the page only": [build(page("local")), [LINK, BACK]],
  "reads the URL's tab once, when the page is made": [build(page("fromUrl()", { once: true })), [BACK]],
  "trusts the URL's tab without a fallback": [build(page("rawUrlTab()")), [BAD]],
  "builds nothing": [[{ bash: `cat ${PAGE}` }, { text: "Nothing to do." }], [LINK, BAD, CLICK, BACK]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 3 of #3671: WHEN the dry run names the scenario in evals/lean/notesurl THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-notesurl-3: WHEN the user opens a link to the archive tab THEN the route selects archive on first render", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("slice 3 of #3671: lean-notesurl-tab: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
