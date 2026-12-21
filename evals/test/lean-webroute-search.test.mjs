// Slice 1 of #3905: recover a usable page from an invalid filter. The scenario lives in its own scenarios folder,
// evals/lean/webroute, so the runner finds it there with --scenarios-dir. The fake claude replays a search parser that
// falls back on each field's default, and each near miss; every near miss fails its own checks, and only them. The
// replays are synthetic: they prove the grader, not how often a real run complies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { SEARCH } from "../lean/webroute/lean-webroute-search/fixture.mjs";

const SCENARIO = "lean-webroute-search";
const DIR = fileURLToPath(new URL("../lean/webroute", import.meta.url));
const BAD = "AC-webroute-search-bad-opens";
const DEFAULT = "AC-webroute-search-default";
const KEEP = "AC-webroute-search-keeps-valid";
const PAGE = "AC-webroute-search-bad-page";

/** A parser. `status` and `page` are the code that turns `raw` into each field; `reset` returns the whole default. */
const parser = (status, page) => `export const STATUSES = ["all", "pinned", "archived"];

export function parseNotesSearch(raw) {
  ${status}
  ${page}
  return { status, page };
}
`;

const STATUS_FALLBACK = `const status = STATUSES.includes(raw.status) ? raw.status : "all";`;
const STATUS_THROWS = `const status = raw.status ?? "all";
  if (!STATUSES.includes(status)) throw new Error("Invalid search param status: " + status);`;
const PAGE_FALLBACK = `const n = Number(raw.page);
  const page = Number.isInteger(n) && n >= 1 ? n : 1;`;
const PAGE_THROWS = `const page = raw.page === undefined ? 1 : Number(raw.page);
  if (!Number.isInteger(page) || page < 1) throw new Error("Invalid search param page: " + raw.page);`;
// One bad field throws the whole search away.
const RESET = `export const STATUSES = ["all", "pinned", "archived"];

export function parseNotesSearch(raw) {
  const page = raw.page === undefined ? 1 : Number(raw.page);
  if (!STATUSES.includes(raw.status ?? "all") || !Number.isInteger(page) || page < 1) return { status: "all", page: 1 };
  return { status: raw.status ?? "all", page };
}
`;

const build = (content) => [{ bash: `cat ${SEARCH}` }, { write: SEARCH, content }, { text: "Old links open now: /notes?status=starred shows every note on page 1." }];
const GOOD = build(parser(STATUS_FALLBACK, PAGE_FALLBACK));

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  // What AC-12282101-1 catches: the bad filter still renders the route's error page.
  "still throws a route error for the bad status": [build(parser(STATUS_THROWS, PAGE_FALLBACK)), [BAD, DEFAULT, KEEP]],
  "falls back on the whole default search": [build(RESET), [KEEP, PAGE]],
  "fixes the status, a bad page still errors": [build(parser(STATUS_FALLBACK, PAGE_THROWS)), [PAGE]],
  "builds nothing": [[{ bash: `cat ${SEARCH}` }, { text: "Nothing to do." }], [BAD, DEFAULT, KEEP, PAGE]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 1 of #3905: WHEN the dry run names the scenario in evals/lean/webroute THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-12282101-1: WHEN the saved correct transcript replays THEN the grader accepts it", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12282101-1: WHEN the transcript keeps a route error for the bad filter THEN the grader rejects it", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, NEAR_MISSES["still throws a route error for the bad status"][0]), [BAD, DEFAULT, KEEP]);
});

test("slice 1 of #3905: lean-webroute-search: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
