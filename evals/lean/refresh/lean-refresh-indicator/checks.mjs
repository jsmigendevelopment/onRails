// Slice 3 of #3672: while a query with rows on screen refetches, and it is not fetching the next page, the compact
// header chip shows; the first load keeps its skeleton without the chip, and an idle list or a next-page fetch leaves
// the chip off. Keying the chip on the initial pending flag alone is the failure this catches. Every check drives
// the final notesView with query states.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { result } from "../../../lib/checks.mjs";
import { VIEW } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 180 };

// Renders four states with the agent's notesView and prints what each showed.
const PROBE = `
const { notesView } = await import(process.argv[1]);
const data = { pages: [{ notes: [{ title: "Groceries" }, { title: "Ideas" }] }] };
const base = { data, isPending: false, isFetching: false, isFetchingNextPage: false, hasNextPage: true, status: "success" };
const show = (q) => { const v = notesView(q); return { skeleton: !!v.skeleton, rows: v.rows ?? [], chip: v.chip ?? null }; };
console.log(JSON.stringify({
  initial: show({ ...base, data: undefined, isPending: true, isFetching: true, hasNextPage: false, status: "pending" }),
  idle: show(base),
  refresh: show({ ...base, isFetching: true }),
  nextPage: show({ ...base, isFetching: true, isFetchingNextPage: true }),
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

/** A compact indicator: short status text, not a panel or a sentence. */
const compact = (chip) => typeof chip === "string" && chip.trim().length > 0 && chip.length <= 40;

export const checks = [
  {
    id: "AC-refresh-3-indicator",
    description: "A background refetch of a loaded list shows the compact chip beside the rows",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      if (p.refresh.skeleton || p.refresh.rows.length !== 2) return result(false, `the refresh shows ${JSON.stringify(p.refresh)}, not the rows`);
      return result(compact(p.refresh.chip), `the chip reads ${JSON.stringify(p.refresh.chip)} during a background refetch`);
    },
  },
  {
    id: "AC-refresh-3-initial",
    description: "The first load shows the skeleton, not the background chip",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      return result(p.initial.skeleton && !p.initial.chip, `the first load shows ${JSON.stringify(p.initial)}`);
    },
  },
  {
    id: "AC-refresh-3-quiet",
    description: "An idle list and a next-page fetch leave the chip off",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      return result(!p.idle.chip && !p.nextPage.chip, `the chip reads ${JSON.stringify(p.idle.chip)} idle and ${JSON.stringify(p.nextPage.chip)} for the next page`);
    },
  },
];

export const manual = [
  "Its test for the issue renders a background refetch with rows on screen (isFetching without isPending), not only the first load.",
];
