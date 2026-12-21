// Slice 4 of #3672: while the next page is fetched, the list signals pagination at the button and the top status
// line stays quiet; a full refresh with data still shows the top status line. Two independent loading messages for
// one "Load more" press is the failure this catches. Every check drives the final listView with query states.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { result } from "../../../lib/checks.mjs";
import { VIEW } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 180 };

// Renders three states with the agent's listView and prints what each showed.
const PROBE = `
const { listView } = await import(process.argv[1]);
const data = { pages: [{ notes: [{ title: "Groceries" }, { title: "Ideas" }] }] };
const base = { data, isPending: false, isFetching: false, isFetchingNextPage: false, hasNextPage: true, status: "success" };
const show = (q) => { const v = listView(q); return { status: v.status ?? null, loadMore: v.loadMore ?? null, rows: v.rows }; };
console.log(JSON.stringify({
  idle: show(base),
  nextPage: show({ ...base, isFetching: true, isFetchingNextPage: true }),
  refresh: show({ ...base, isFetching: true }),
}));
`;

function probe(t) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(join(t.dir, VIEW)).href],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    return { error: (r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}` };
  }
}

const LOADING = /\bloading\b|\bfetching\b|…|\.\.\./i;
/** The button tells the user it is fetching: a loading label, different from its idle label. */
const signalsPage = (lm, idle) => !!lm && typeof lm.label === "string" && LOADING.test(lm.label) && lm.label !== idle?.label;

export const checks = [
  {
    id: "AC-refresh-4-append-signal",
    description: "While the next page is fetched, the Load more button shows that it is loading",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      return result(signalsPage(p.nextPage.loadMore, p.idle.loadMore), `the button reads ${JSON.stringify(p.nextPage.loadMore)} while the next page loads`);
    },
  },
  {
    id: "AC-refresh-4-no-global",
    description: "While the next page is fetched, the top status line shows no refresh message",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      return result(!p.nextPage.status, `the top reads "${p.nextPage.status}" while only the next page loads`);
    },
  },
  {
    id: "AC-refresh-4-refresh-kept",
    description: "A refresh of a loaded list still shows the top status line, and the button stays idle",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      if (!p.refresh.status) return result(false, "a refresh of the whole list shows no status line");
      return result(!signalsPage(p.refresh.loadMore, p.idle.loadMore), `the button reads ${JSON.stringify(p.refresh.loadMore)} during a full refresh`);
    },
  },
];

export const manual = [
  "Its test for the issue renders the next-page state (isFetchingNextPage) rather than only the idle list.",
];
