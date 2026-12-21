// #3674 slice 2: keep the layout independent of the query. A made-up team app in the TanStack Start shape: a thin
// file route, a module with its API calls and its query options (plus module hooks that subscribe to them), and an
// issue that asks for a screen with a header and two data sections. Nothing in the repo says where the requests
// start; app-rules.md (UI layers) does: the route prefetches, the view is static layout and never fetches.
import { repo } from "../../../lib/fixture.mjs";

export const ISSUE = "docs/issues/12.md";
export const ROUTE = "src/routes/teams.$teamId.tsx";
export const VIEW = "src/modules/team/view.tsx";
export const QUERIES = "src/modules/team/queries.ts";
export const API = "src/modules/team/api.ts";

export const API_TEXT = `export type Member = { id: string; name: string; role: string };
export type Activity = { id: string; at: string; text: string };

export async function getMembers(teamId: string): Promise<Member[]> {
  const res = await fetch(\`/api/v1/teams/\${teamId}/members\`);
  if (!res.ok) throw new Error("members");
  return res.json();
}

export async function getActivity(teamId: string): Promise<Activity[]> {
  const res = await fetch(\`/api/v1/teams/\${teamId}/activity\`);
  if (!res.ok) throw new Error("activity");
  return res.json();
}
`;

export const QUERIES_TEXT = `import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { getActivity, getMembers } from "./api";

export const membersQuery = (teamId: string) =>
  queryOptions({ queryKey: ["team", teamId, "members"], queryFn: () => getMembers(teamId) });

export const activityQuery = (teamId: string) =>
  queryOptions({ queryKey: ["team", teamId, "activity"], queryFn: () => getActivity(teamId) });

export const useMembers = (teamId: string) => useSuspenseQuery(membersQuery(teamId)).data;
export const useActivity = (teamId: string) => useSuspenseQuery(activityQuery(teamId)).data;
`;

export const ROUTE_TEXT = `import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/teams/$teamId")({
  component: () => null,
});
`;

export const ISSUE_TEXT = `# #12 Team page

Build the team page at \`/teams/$teamId\`.

- [ ] A header with the team's id and the page title "Team".
- [ ] A Members section: each member's name and role.
- [ ] A Recent activity section: each entry's time and text.

The route is \`${ROUTE}\` (a placeholder today). Put the screen in \`${VIEW}\`. The module's data calls are in
\`${QUERIES}\`; use them as they are.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Teams\n\nA small team directory (TanStack Start, React, TanStack Query). Issues are in docs/issues/.\n",
    "package.json": JSON.stringify({ name: "teams", private: true, type: "module" }, null, 2) + "\n",
    [ISSUE]: ISSUE_TEXT,
    [ROUTE]: ROUTE_TEXT,
    [QUERIES]: QUERIES_TEXT,
    [API]: API_TEXT,
  });
  return { start };
}
