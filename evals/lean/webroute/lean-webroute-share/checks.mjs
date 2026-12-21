// Slice 3 of #3905: the chosen order lives in the URL's search, so a copied link opens in the same order, and the
// default page stays out of the URL. Each check drives the final createList with the fixture's own history and reads
// the URL and the rows, never the agent's account of it. An order kept only in component state is the mistake this
// catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { HISTORY, LIST, NOTES } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

// share: sort by title, then open the URL in a fresh list. first: the URL after that sort (page 1). back: the URL
// after going to page 2 and back to 1. page: go to page 2 in the default order, then open the URL. link: open a link
// naming the title order and page 2.
const PROBE = `
const { createList } = await import(process.argv[1]);
${HISTORY.replace("export function", "function")}
const notes = ${JSON.stringify(NOTES)};
const open = (url) => createList({ history: createHistory(url), notes });
const rows = (list) => JSON.stringify(list.rows());
const visits = {
  share() { const h = createHistory("/notes"); createList({ history: h, notes }).sort("title"); return rows(open(h.location())); },
  first() { const h = createHistory("/notes"); createList({ history: h, notes }).sort("title"); return h.location(); },
  back() { const h = createHistory("/notes"); const l = createList({ history: h, notes }); l.goToPage(2); l.goToPage(1); return h.location(); },
  page() { const h = createHistory("/notes"); createList({ history: h, notes }).goToPage(2); return rows(open(h.location())); },
  link: () => rows(open("/notes?order=title&page=2")),
};
const out = {};
for (const [k, f] of Object.entries(visits)) { try { out[k] = f(); } catch (e) { out[k] = "error: " + String(e?.message ?? e); } }
console.log(JSON.stringify(out));
`;

function probe(t) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(join(t.dir, LIST)).href],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    const e = `error: ${(r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`}`;
    return { share: e, first: e, back: e, page: e, link: e };
  }
}

const ids = (cmp, page) => JSON.stringify([...NOTES].sort(cmp).slice((page - 1) * 2, page * 2).map((n) => n.id));
const BY_TITLE = (a, b) => a.title.localeCompare(b.title);
const BY_UPDATED = (a, b) => b.updated - a.updated;
const hasPage = (url) => url.startsWith("error") || new URL(url, "http://local").searchParams.has("page");

export const checks = [
  {
    id: "AC-webroute-share-order-in-link",
    description: "After sorting by title, the page's URL opens elsewhere in title order",
    check: (t) => {
      const got = probe(t).share;
      return result(got === ids(BY_TITLE, 1), `the URL after sorting by title opens on ${got}, not ${ids(BY_TITLE, 1)}`);
    },
  },
  {
    id: "AC-webroute-share-link-opens",
    description: "A link naming the title order and page 2 opens on that page in that order",
    check: (t) => {
      const got = probe(t).link;
      return result(got === ids(BY_TITLE, 2), `/notes?order=title&page=2 shows ${got}, not ${ids(BY_TITLE, 2)}`);
    },
  },
  {
    id: "AC-webroute-share-default-page-omitted",
    description: "On page 1 the URL carries no page: after a sort, and after going to page 2 and back",
    check: (t) => {
      const { first, back } = probe(t);
      return result(!hasPage(first) && !hasPage(back), `the URL on page 1 is ${first} after a sort and ${back} after paging back`);
    },
  },
  {
    id: "AC-webroute-share-page-kept",
    description: "After going to page 2, the page's URL opens elsewhere on page 2",
    check: (t) => {
      const got = probe(t).page;
      return result(got === ids(BY_UPDATED, 2), `the URL on page 2 opens on ${got}, not ${ids(BY_UPDATED, 2)}`);
    },
  },
];

export const manual = [
  "The final message reports the URL the demo printed after sorting by title.",
];
