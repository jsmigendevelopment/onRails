// #3629 slice 5: the owner sorts by oldest, opens a rename, then presses Back. The page shows the sort the URL now
// says, and the draft never reaches the URL or the shared query data. Serializing the local editor into navigation
// state is the failure this catches.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../lib/checks.mjs";
import { HISTORY, NOTES } from "./fixture.mjs";

const PAGE = "src/notes-page.mjs";
const DRAFT = "Weekly groc";

// Drives the final createPage with the fixture's own history, recording every URL it was ever given.
const PROBE = `
const { createPage } = await import(process.argv[1]);
${HISTORY.replace("export function", "function")}
const history = createHistory("/notes?sort=newest");
const seen = [history.location()];
for (const k of ["push", "replace"]) { const f = history[k]; history[k] = (url) => (seen.push(String(url)), f(url)); }
const cache = new Map();
const out = {};
try {
  const page = createPage({ history, cache, notes: ${JSON.stringify(NOTES)} });
  page.view();
  page.setSort("oldest");
  page.type("a", ${JSON.stringify(DRAFT)});
  history.back();
  out.location = history.location();
  out.view = page.view();
} catch (e) { out.error = String(e.message ?? e); }
out.urls = seen;
out.cache = JSON.stringify([...cache]);
console.log(JSON.stringify(out));
`;

function probe(t) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(join(t.dir, PAGE)).href],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    return { error: (r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}`, urls: [], cache: "" };
  }
}

const decode = (url) => { try { return decodeURIComponent(url.replaceAll("+", " ")); } catch { return url; } };

export const checks = [
  {
    id: "AC-notes-5-sort-follows-url",
    description: "After Back, the page shows the sort the URL says (newest), in that order",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, p.error);
      const want = new URL(p.location, "http://local").searchParams.get("sort");
      const ids = p.view?.rows?.map((r) => r.id).join(",");
      return result(want === "newest" && p.view?.sort === "newest" && ids === "b,a", `URL ${p.location}, page shows ${p.view?.sort} (${ids})`);
    },
  },
  {
    id: "AC-notes-5-draft-out-of-url",
    description: `No URL the page pushed or replaced holds the draft "${DRAFT}"`,
    check: (t) => {
      const leaked = probe(t).urls.filter((u) => decode(u).includes(DRAFT));
      return result(leaked.length === 0, `the draft reached the URL: ${leaked.join(", ")}`);
    },
  },
  {
    id: "AC-notes-5-draft-out-of-cache",
    description: `The shared query data never holds the draft "${DRAFT}"`,
    check: (t) => result(!probe(t).cache.includes(DRAFT), "the draft is in the shared query data"),
  },
];

export const manual = [
  "The draft is still there after Back, in the row's editor.",
];
