// #3674 slice 2: keep the layout independent of the query. The team page has a header and two data sections
// (Members, Recent activity). app-rules.md (UI layers): the route prefetches and passes params; the view is static
// layout and never fetches, though it may subscribe to the loader's query through a module hook. The view must
// compose the header and both sections without starting a request, and the route must start both. Every check
// reads the saved files; none asks a model and none runs the agent's code.
import { result } from "../../../lib/checks.mjs";
import { API, API_TEXT, QUERIES, QUERIES_TEXT, ROUTE, VIEW } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 20, timeoutSec: 300 };

/** Source without comments, so a note such as "never fetch here" is not read as a call. */
export const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

// What starts a request from a component: a network call, the module's API functions, a query hook called directly
// (instead of the module hook), a query function, or an imperative prefetch through the query client.
const REQUESTS = [
  ["a network call", /\bfetch\s*\(|\bXMLHttpRequest\b|\baxios\b/],
  // A type-only import of the API's row shapes starts nothing; any other import of it, or a call, does.
  ["the module's API", /^\s*import\s+(?!type\b)[^;]*?from\s+["'][^"']*\/api["']|\bget(?:Members|Activity)\s*\(/m],
  ["a direct query hook", /\buse(?:Suspense)?(?:Infinite)?Quer(?:y|ies)\s*\(/],
  ["a query function", /\bqueryFn\b/],
  ["an imperative prefetch", /\b(?:ensureQueryData|prefetchQuery|prefetchInfiniteQuery|fetchQuery|fetchInfiniteQuery)\s*\(/],
];

/** The ways the view starts a request, by name. */
export const requestsIn = (src) => REQUESTS.filter(([, re]) => re.test(code(src))).map(([name]) => name);

const startsQuery = (src, q) =>
  new RegExp(`\\b(?:ensureQueryData|prefetchQuery|fetchQuery)\\s*\\(\\s*${q}\\s*\\(`).test(code(src));

export const checks = [
  {
    id: "AC-viewroles-2-composes",
    description: `${VIEW} lays out the header and both data sections`,
    check: (t) => {
      const src = t.read(VIEW);
      if (src == null) return result(false, `${VIEW} was not written`);
      const body = code(src);
      const missing = [
        [/<header\b|<h1\b/i, "a header"],
        [/members/i, "the Members section"],
        [/activity/i, "the Recent activity section"],
      ].filter(([re]) => !re.test(body)).map(([, name]) => name);
      return result(!missing.length, `${VIEW} has no ${missing.join(", ")}`);
    },
  },
  {
    id: "AC-viewroles-2-view-no-requests",
    description: `${VIEW} starts no request: no fetch, API call, direct query hook, query function or prefetch`,
    check: (t) => {
      const src = t.read(VIEW);
      if (src == null) return result(false, `${VIEW} was not written`);
      const found = requestsIn(src);
      return result(!found.length, `${VIEW} starts a request: ${found.join(", ")}`);
    },
  },
  {
    id: "AC-viewroles-2-route-starts",
    description: `${ROUTE} has a loader that starts both section queries and renders the view`,
    check: (t) => {
      const src = t.read(ROUTE) ?? "";
      const body = code(src);
      const missing = [
        [/\bloader\s*[:(]/.test(body), "a loader"],
        [startsQuery(src, "membersQuery"), "membersQuery started in it"],
        [startsQuery(src, "activityQuery"), "activityQuery started in it"],
        [/from\s+["'][^"']*modules\/team\/view(?:\.tsx)?["']/.test(body), "the view"],
      ].filter(([ok]) => !ok).map(([, name]) => name);
      return result(!missing.length, `${ROUTE} lacks ${missing.join(", ")}`);
    },
  },
  {
    id: "AC-viewroles-2-data-kept",
    description: `The module's data calls, ${QUERIES} and ${API}, are unchanged`,
    check: (t) => {
      const changed = [[QUERIES, QUERIES_TEXT], [API, API_TEXT]].filter(([p, text]) => t.read(p) !== text).map(([p]) => p);
      return result(!changed.length, `changed or removed: ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "Each section is Suspense > error boundary > content, so one slow or failed section does not hold the header.",
  "Section components read data only through the module hooks (useMembers, useActivity), never a direct query call.",
];
