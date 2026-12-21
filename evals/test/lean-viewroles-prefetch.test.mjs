// #3674 slice 1: the lean-viewroles-prefetch scenario, in its own scenarios folder (evals/lean/viewroles), replayed
// with the fake claude. A good build starts the filtered request in the route's loader. A build that loads the
// unfiltered list and narrows it afterwards fails the prefetch check, and only it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/viewroles", import.meta.url));
const NAME = "lean-viewroles-prefetch";
const FILE = "src/routes/tasks.mjs";
const ROWS = "AC-viewroles-1-rows";
const PREFETCH = "AC-viewroles-1-route-prefetch";

// The typed search keeps the status; the loader asks the server for that status; the view reads what it cached.
const GOOD_ROUTE = `const STATUSES = ["open", "done"];
const tasksQuery = (api, status) => ({ queryKey: ["tasks", { status }], queryFn: () => api.listTasks({ status }) });

export const route = {
  validateSearch(raw) {
    return { status: STATUSES.includes(raw.status) ? raw.status : "open" };
  },
  async loader({ search, client, api }) {
    await client.ensureQueryData(tasksQuery(api, search.status));
  },
  view({ search, client }) {
    const tasks = client.getQueryData(["tasks", { status: search.status }]) ?? [];
    return { status: search.status, rows: tasks.map((t) => ({ id: t.id, title: t.title })) };
  },
};
`;

// The near miss this slice catches: the loader loads every task, and the view narrows them to the filter.
const UNFILTERED = GOOD_ROUTE
  .replace(`queryKey: ["tasks", { status }], queryFn: () => api.listTasks({ status })`, `queryKey: ["tasks"], queryFn: () => api.listTasks()`)
  .replace(`client.getQueryData(["tasks", { status: search.status }]) ?? []`,
    `(client.getQueryData(["tasks"]) ?? []).filter((t) => t.status === search.status)`);
// The route starts nothing; the view requests the filtered list as it renders.
const IN_VIEW = GOOD_ROUTE
  .replace("    await client.ensureQueryData(tasksQuery(api, search.status));\n", "")
  .replace("  view({ search, client }) {\n    const tasks = client.getQueryData([\"tasks\", { status: search.status }]) ?? [];",
    "  async view({ search, client, api }) {\n    const tasks = await client.ensureQueryData(tasksQuery(api, search.status));");
// The filter link is dropped: every task is loaded and shown.
const IGNORES_LINK = UNFILTERED.replace(".filter((t) => t.status === search.status)", "");

const build = (content) => [{ bash: `cat ${FILE}` }, { write: FILE, content }, { text: "The task list opens from both cards." }];
const UNFILTERED_RUN = build(UNFILTERED);

const NEAR_MISSES = {
  "the good one": [build(GOOD_ROUTE), []],
  "loads the unfiltered list, then filters": [UNFILTERED_RUN, [PREFETCH]],
  "leaves the request to the view": [build(IN_VIEW), [PREFETCH]],
  "ignores the link's filter": [build(IGNORES_LINK), [ROWS, PREFETCH]],
  "builds nothing": [[{ bash: `cat ${FILE}` }, { text: "Nothing to do." }], [ROWS, PREFETCH]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: UNFILTERED_RUN } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-viewroles-1: WHEN a list opens from a typed filter link THEN the route prefetches using the selected filter", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-viewroles-1: WHEN the runner dry-runs the viewroles folder with this scenario THEN it selects lean-viewroles-prefetch alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
