// Slice 3 of #3905: a list with a chosen order and a default page stays shareable. Each check drives the final
// createList with the fixture's own history: one process makes the picks and keeps only the URL, a second process
// builds the list again from that URL and reads rows(), never the agent's account of it. Two processes, so an order
// kept only in component state (or module state) is lost the way a shared link loses it. That is the mistake this
// rejects; the default page left in the URL is the second.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { HISTORY, LIST, NOTES, PAGE_SIZE } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

const PRELUDE = `
const { createList } = await import(process.argv[1]);
${HISTORY.replace("export function", "function")}
const notes = ${JSON.stringify(NOTES)};
`;

// Opens /notes, makes each pick in turn ({ sort } or { page }), and prints the URL the browser would keep.
const PICK = `${PRELUDE}
const history = createHistory("/notes");
const list = createList({ history, notes });
for (const p of JSON.parse(process.argv[2])) "sort" in p ? list.setSort(p.sort) : list.setPage(p.page);
console.log(JSON.stringify(String(history.location())));
`;

// Builds the list from nothing but a URL, as a shared link does, and prints the row ids in order.
const OPEN = `${PRELUDE}
const list = createList({ history: createHistory(process.argv[2]), notes });
console.log(JSON.stringify(list.rows().map((r) => r.id).join(",")));
`;

function node(t, script, arg) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script, pathToFileURL(join(t.dir, LIST)).href, arg],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return { ok: r.status === 0, out: JSON.parse(r.stdout.trim().split("\n").at(-1)) };
  } catch {
    return { ok: false, out: `error: ${(r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`}` };
  }
}

/** The URL after the picks, and the rows a fresh open of it shows: { url, rows } or { error }. */
function shareAfter(t, picks) {
  const picked = node(t, PICK, JSON.stringify(picks));
  if (!picked.ok) return { error: picked.out };
  const opened = node(t, OPEN, picked.out);
  return opened.ok ? { url: picked.out, rows: opened.out } : { url: picked.out, error: opened.out };
}

const rowsOf = (order, page = 1) => {
  const by = {
    newest: (x, y) => y.created.localeCompare(x.created),
    oldest: (x, y) => x.created.localeCompare(y.created),
    title: (x, y) => x.title.localeCompare(y.title),
  }[order];
  return [...NOTES].sort(by).slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((n) => n.id).join(",");
};

const searchOf = (url) => new URL(url, "http://local").searchParams;
const TITLE_BACK_TO_FIRST = [{ sort: "title" }, { page: 2 }, { page: 1 }];

export const checks = [
  {
    id: "AC-webroute-share-order-in-search",
    description: "After picking Title, the link carries the order in search and a fresh open shows title order",
    check: (t) => {
      const got = shareAfter(t, [{ sort: "title" }]);
      if (got.error) return result(false, `pick Title, open the link: ${got.error}`);
      const inSearch = Object.values(Object.fromEntries(searchOf(got.url))).includes("title");
      return result(inSearch && got.rows === rowsOf("title"),
        `pick Title: the link is ${got.url} and opens ${got.rows}, not a search param with title opening ${rowsOf("title")}`);
    },
  },
  {
    id: "AC-webroute-share-default-page-omitted",
    description: "After paging forward and back to the first page, the link names no page",
    check: (t) => {
      const got = shareAfter(t, TITLE_BACK_TO_FIRST);
      if (got.error) return result(false, `pick Title, page 2, page 1: ${got.error}`);
      return result(!searchOf(got.url).has("page") && got.rows === rowsOf("title"),
        `pick Title, page 2, page 1: the link is ${got.url} and opens ${got.rows}; want no page param and ${rowsOf("title")}`);
    },
  },
  {
    id: "AC-webroute-share-second-page-kept",
    description: "A link made on page 2 opens page 2 in the chosen order",
    check: (t) => {
      const got = shareAfter(t, [{ sort: "title" }, { page: 2 }]);
      const shown = got.error ?? `${got.rows} at ${got.url}`;
      return result(got.rows === rowsOf("title", 2), `pick Title, page 2, open the link: ${shown}, not ${rowsOf("title", 2)}`);
    },
  },
];

export const manual = [
  "The final message reports what the demo printed: the link and the rows it opens.",
];
