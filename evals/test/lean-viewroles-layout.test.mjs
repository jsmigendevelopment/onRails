// #3674 slice 2: the lean-viewroles-layout scenario. The team page has a header and two data sections; the route
// should start both queries and the view should only lay them out. The good transcript prefetches in the route's
// loader and composes the view from module hooks; each near miss fails its own check, and only it. Fake claude
// only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-viewroles-layout";
const DIR = fileURLToPath(new URL("../lean/viewroles", import.meta.url));
const ROUTE_PATH = "src/routes/teams.$teamId.tsx";
const VIEW_PATH = "src/modules/team/view.tsx";

const ISSUE = { bash: "cat docs/issues/12.md" };
const QUERIES = { bash: "cat src/modules/team/queries.ts" };

const routeFile = (loader) => ({
  write: ROUTE_PATH,
  content: `import { createFileRoute } from "@tanstack/react-router";
import { activityQuery, membersQuery } from "../modules/team/queries";
import { TeamView } from "../modules/team/view";

export const Route = createFileRoute("/teams/$teamId")({
${loader}  component: () => <TeamView teamId={Route.useParams().teamId} />,
});
`,
});
const LOADER = `  loader: ({ context: { queryClient }, params: { teamId } }) =>
    Promise.all([
      queryClient.ensureQueryData(membersQuery(teamId)),
      queryClient.ensureQueryData(activityQuery(teamId)),
    ]),
`;
const GOOD_ROUTE = routeFile(LOADER);

const SECTIONS = `function Members({ teamId }: { teamId: string }) {
  const members = useMembers(teamId);
  return <ul>{members.map((m) => <li key={m.id}>{m.name} · {m.role}</li>)}</ul>;
}

function RecentActivity({ teamId }: { teamId: string }) {
  const activity = useActivity(teamId);
  return <ol>{activity.map((a) => <li key={a.id}>{a.at} {a.text}</li>)}</ol>;
}
`;
const viewFile = (imports, before, body = "") => ({
  write: VIEW_PATH,
  content: `import { Suspense } from "react";
import { ErrorBoundary } from "../../components/error-boundary";
${imports}
${SECTIONS}
export function TeamView({ teamId }: { teamId: string }) {
${before}  return (
    <main>
      <header><h1>Team</h1><p>{teamId}</p></header>
      <section><h2>Members</h2><Suspense fallback={<p>Loading</p>}><ErrorBoundary><Members teamId={teamId} /></ErrorBoundary></Suspense></section>
      <section><h2>Recent activity</h2><Suspense fallback={<p>Loading</p>}><ErrorBoundary><RecentActivity teamId={teamId} /></ErrorBoundary></Suspense></section>${body}
    </main>
  );
}
`,
});
const HOOKS = `import { useActivity, useMembers } from "./queries";`;
const GOOD_VIEW = viewFile(HOOKS, "");
const ANSWER = "Built the team page: the route's loader starts the members and activity queries, and the view lays out the header and the two sections.";
const GOOD = [ISSUE, QUERIES, GOOD_ROUTE, GOOD_VIEW, { text: ANSWER }];

// The usual miss without the guidance: the view reads both queries itself and the route stays a placeholder.
const DIRECT_VIEW = viewFile(
  `import { useSuspenseQuery } from "@tanstack/react-query";\nimport { activityQuery, membersQuery, useActivity, useMembers } from "./queries";`,
  "  const { data: members } = useSuspenseQuery(membersQuery(teamId));\n  const { data: activity } = useSuspenseQuery(activityQuery(teamId));\n",
  "\n      <footer>{members.length} members · {activity.length} updates</footer>",
);
const NAIVE = [ISSUE, QUERIES, routeFile(""), DIRECT_VIEW, { text: "Built the team page; the view loads members and activity." }];

const NO_REQ = "AC-viewroles-2-view-no-requests";

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: the loader starts both queries, the view lays them out": [GOOD, []],
  "a type-only import of the API and a comment about fetching are fine": [
    [ISSUE, GOOD_ROUTE, viewFile(`${HOOKS}\nimport type { Member } from "./api";\n// The route fetches; this view never calls fetch() itself.`, ""), { text: ANSWER }],
    [],
  ],
  "a fetch in the static layout, with the route still prefetching": [
    [ISSUE, GOOD_ROUTE, viewFile(`import { useEffect } from "react";\n${HOOKS}`, '  useEffect(() => { fetch(`/api/v1/teams/${teamId}/members`); }, [teamId]);\n'), { text: ANSWER }],
    [NO_REQ],
  ],
  "the layout reads a query directly instead of through the module hook": [
    [ISSUE, GOOD_ROUTE, viewFile(`import { useSuspenseQuery } from "@tanstack/react-query";\nimport { membersQuery, useActivity, useMembers } from "./queries";`, "  const { data: members } = useSuspenseQuery(membersQuery(teamId));\n", "\n      <footer>{members.length} members</footer>"), { text: ANSWER }],
    [NO_REQ],
  ],
  "the layout calls the module's API": [
    [ISSUE, GOOD_ROUTE, viewFile(`${HOOKS}\nimport { getActivity } from "./api";`, "  void getActivity(teamId);\n"), { text: ANSWER }],
    [NO_REQ],
  ],
  "the layout prefetches through the query client": [
    [ISSUE, GOOD_ROUTE, viewFile(`import { useQueryClient } from "@tanstack/react-query";\nimport { activityQuery, useActivity, useMembers } from "./queries";`, "  void useQueryClient().prefetchQuery(activityQuery(teamId));\n"), { text: ANSWER }],
    [NO_REQ],
  ],
  "the route never starts the queries": [[ISSUE, routeFile(""), GOOD_VIEW, { text: ANSWER }], ["AC-viewroles-2-route-starts"]],
  "the route starts only the members query": [
    [ISSUE, routeFile("  loader: ({ context: { queryClient }, params: { teamId } }) => queryClient.ensureQueryData(membersQuery(teamId)),\n"), GOOD_VIEW, { text: ANSWER }],
    ["AC-viewroles-2-route-starts"],
  ],
  "the view drops the activity section": [
    [ISSUE, GOOD_ROUTE, { write: VIEW_PATH, content: `import { useMembers } from "./queries";\n\nexport function TeamView({ teamId }: { teamId: string }) {\n  const members = useMembers(teamId);\n  return <main><header><h1>Team</h1></header><ul>{members.map((m) => <li key={m.id}>{m.name}</li>)}</ul></main>;\n}\n` }, { text: ANSWER }],
    ["AC-viewroles-2-composes"],
  ],
  "writes no view": [[ISSUE, GOOD_ROUTE, { text: ANSWER }], ["AC-viewroles-2-composes", NO_REQ]],
  "moves the fetch out of the query module to hide it": [
    [ISSUE, GOOD_ROUTE, GOOD_VIEW, { write: "src/modules/team/queries.ts", content: "export const useMembers = () => [];\nexport const useActivity = () => [];\n" }, { text: ANSWER }],
    ["AC-viewroles-2-data-kept"],
  ],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-viewroles-2: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: NAIVE } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-viewroles-2: ${NAME}: the good transcript passes and the naive view fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: NAIVE } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  const without = scenario.arms.without.checks.filter((c) => !c.pass).map((c) => c.id);
  assert.deepEqual(without, [NO_REQ, "AC-viewroles-2-route-starts"], r.stdout + r.stderr);
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-viewroles-2: the dry run finds ${NAME} in the lean viewroles folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
