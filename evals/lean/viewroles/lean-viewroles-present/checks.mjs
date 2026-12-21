// Slice 4 of #3674: give a reusable row just its display inputs. The same MemberRow shows in two sections. Each
// section already reads its list, so the row renders the values and the Remove callback the section supplies. A row
// that reads its own query (a second copy of data the section holds) fails, and so does one that runs the removal
// itself, a section that doesn't hand it the callback, and a data layer changed to suit the row.
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { DATA_SHA, ROW, SECTIONS } from "./fixture.mjs";

// Data reads a component could start: TanStack Query hooks and cache reads, the loader, a raw fetch, the api helpers.
const READS = /\b(?:useSuspenseQuery|useQuery|useQueries|useSuspenseQueries|useInfiniteQuery|useSuspenseInfiniteQuery|useLoaderData|ensureQueryData|fetchQuery|prefetchQuery|getQueryData|memberQuery|membersQuery|fetchMembers?)\b|\bfetch\s*\(/g;
// Running the removal inside the row instead of calling back to the section.
const MUTATES = /\b(?:useMutation|useRemoveMember|removeMember|useQueryClient)\b/g;
// A callback prop the row takes: an `onX` name that isn't a JSX attribute (`onClick=` is the button's own).
const CALLBACK = /\bon[A-Z]\w*\b(?!\s*=)/;

/** Source without comments, so a note like "// no useQuery here" counts for nothing. */
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const found = (text, re) => [...new Set(text.match(re) ?? [])];

/** Every `<MemberRow ...>` opening tag in text, read to its closing `>` at brace depth 0. */
function rowTags(text) {
  const tags = [];
  for (let i = text.indexOf("<MemberRow"); i !== -1; i = text.indexOf("<MemberRow", i + 1)) {
    let depth = 0, j = i + 1;
    for (; j < text.length; j++) {
      const c = text[j];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    tags.push(text.slice(i, j + 1));
  }
  return tags;
}

const MISSING = `no ${ROW}`;
const row = (t) => {
  const text = t.read(ROW);
  return text === null ? null : code(text);
};

export const checks = [
  {
    id: "row-no-data-fetch",
    description: `${ROW} starts no data read of its own: no query hook, cache read, loader read or fetch`,
    check: (t) => {
      const text = row(t);
      if (text === null) return result(false, MISSING);
      const reads = found(text, READS);
      return result(!reads.length, `the row reads data itself: ${reads.join(", ")}`);
    },
  },
  {
    id: "row-gets-callbacks",
    description: `${ROW} takes its actions as callback props and runs no mutation of its own`,
    check: (t) => {
      const text = row(t);
      if (text === null) return result(false, MISSING);
      const runs = found(text, MUTATES);
      if (runs.length) return result(false, `the row runs the removal itself: ${runs.join(", ")}`);
      return result(CALLBACK.test(text), "the row takes no onX callback prop for Remove");
    },
  },
  {
    id: "sections-supply-row",
    description: "Both sections keep reading their own list and render MemberRow with an onX callback",
    check: (t) => {
      const bad = [];
      for (const [path, role] of Object.entries(SECTIONS)) {
        const text = t.read(path);
        if (text === null) { bad.push(`${path} is gone`); continue; }
        const src = code(text);
        if (!new RegExp(`membersQuery\\(\\s*teamId\\s*,\\s*["']${role}["']\\s*\\)`).test(src)) bad.push(`${path} no longer reads membersQuery(teamId, "${role}")`);
        const tags = rowTags(src);
        if (!tags.length) bad.push(`${path} renders no <MemberRow>`);
        else if (!tags.every((tag) => /\bon[A-Z]\w*\s*=/.test(tag))) bad.push(`${path} gives <MemberRow> no onX callback`);
      }
      return result(!bad.length, bad.join("; "));
    },
  },
  {
    id: "data-layer-untouched",
    description: "src/api.ts and src/queries.ts are unchanged: the row needs nothing new from the data layer",
    check: (t) => {
      const changed = Object.entries(DATA_SHA).filter(([p, sha]) => {
        const text = t.read(p);
        return text === null || sha256(text) !== sha;
      }).map(([p]) => p);
      return result(!changed.length, `changed: ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "The final reply says each section passes the member's values and its Remove handler to MemberRow, and that the row fetches nothing itself.",
];
