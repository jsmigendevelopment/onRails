// Slice 4 of #3674: a TanStack Start team page whose route prefetches two member lists. The Admins and Members
// sections each read their list and repeat the same row markup. The task asks for one reusable MemberRow. The data
// layer already offers `memberQuery(id)` and `useRemoveMember()`, so a row can easily fetch its own copy of a member
// and run the mutation itself. The kit's guidance makes components presentational: the section supplies the values
// and the callback. Disposable: it lives only in the run's temp folder.
import { repo, sha256 } from "../../../lib/fixture.mjs";

/** The reusable row the person asks for. */
export const ROW = "src/components/MemberRow.tsx";
/** The two sections that show the row, each with the list query it already reads. */
export const SECTIONS = {
  "src/sections/AdminsSection.tsx": "admin",
  "src/sections/MembersSection.tsx": "member",
};

const section = (name, role, title) => `import { useSuspenseQuery } from "@tanstack/react-query";
import { membersQuery, useRemoveMember } from "../queries";

export function ${name}({ teamId }: { teamId: string }) {
  const { data: members } = useSuspenseQuery(membersQuery(teamId, "${role}"));
  const remove = useRemoveMember(teamId);
  return (
    <section aria-labelledby="${role}s-title">
      <h2 id="${role}s-title">${title}</h2>
      <ul className="divide-y">
        {members.map((m) => (
          <li key={m.id} className="flex items-center justify-between py-2">
            <div>
              <p className="font-medium">{m.name}</p>
              <p className="text-sm text-muted-foreground">{m.email}</p>
            </div>
            <span className="text-sm">{m.role}</span>
            <button type="button" onClick={() => remove.mutate(m.id)} disabled={remove.isPending}>
              Remove
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
`;

/** The data layer. The row needs nothing new from it, so it stays as it is. */
export const DATA = {
  "src/api.ts": `export type Member = { id: string; name: string; email: string; role: "admin" | "member" };

export async function fetchMembers(teamId: string, role: Member["role"]): Promise<Member[]> {
  const res = await fetch(\`/api/teams/\${teamId}/members?role=\${role}\`);
  if (!res.ok) throw new Error("Could not load members");
  return res.json();
}

export async function fetchMember(id: string): Promise<Member> {
  const res = await fetch(\`/api/members/\${id}\`);
  if (!res.ok) throw new Error("Could not load the member");
  return res.json();
}

export async function removeMember(teamId: string, id: string): Promise<void> {
  const res = await fetch(\`/api/teams/\${teamId}/members/\${id}\`, { method: "DELETE" });
  if (!res.ok) throw new Error("Could not remove the member");
}
`,
  "src/queries.ts": `import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { fetchMember, fetchMembers, removeMember, type Member } from "./api";

export const membersQuery = (teamId: string, role: Member["role"]) =>
  queryOptions({ queryKey: ["teams", teamId, "members", role], queryFn: () => fetchMembers(teamId, role) });

// Used by the member profile page.
export const memberQuery = (id: string) => queryOptions({ queryKey: ["members", id], queryFn: () => fetchMember(id) });

export function useRemoveMember(teamId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => removeMember(teamId, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["teams", teamId, "members"] }),
  });
}
`,
};
export const DATA_SHA = Object.fromEntries(Object.entries(DATA).map(([p, text]) => [p, sha256(text)]));

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "teamspace", private: true, type: "module", dependencies: { "@tanstack/react-query": "^5.62.0", "@tanstack/react-router": "^1.95.0", react: "^19.0.0" } }, null, 2) + "\n",
    ...DATA,
    "src/routes/teams.$teamId.tsx": `import { createFileRoute } from "@tanstack/react-router";
import { membersQuery } from "../queries";
import { TeamView } from "../views/TeamView";

export const Route = createFileRoute("/teams/$teamId")({
  loader: ({ context: { queryClient }, params: { teamId } }) => {
    queryClient.prefetchQuery(membersQuery(teamId, "admin"));
    queryClient.prefetchQuery(membersQuery(teamId, "member"));
  },
  component: () => <TeamView teamId={Route.useParams().teamId} />,
});
`,
    "src/views/TeamView.tsx": `import { Suspense } from "react";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { AdminsSection } from "../sections/AdminsSection";
import { MembersSection } from "../sections/MembersSection";

export function TeamView({ teamId }: { teamId: string }) {
  return (
    <main className="space-y-8">
      <h1>Team</h1>
      <Suspense fallback={<p>Loading admins…</p>}>
        <ErrorBoundary><AdminsSection teamId={teamId} /></ErrorBoundary>
      </Suspense>
      <Suspense fallback={<p>Loading members…</p>}>
        <ErrorBoundary><MembersSection teamId={teamId} /></ErrorBoundary>
      </Suspense>
    </main>
  );
}
`,
    "src/components/ErrorBoundary.tsx": `import { Component, type ReactNode } from "react";

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() { return this.state.error ? <p role="alert">This section could not load.</p> : this.props.children; }
}
`,
    "src/sections/AdminsSection.tsx": section("AdminsSection", "admin", "Admins"),
    "src/sections/MembersSection.tsx": section("MembersSection", "member", "Members"),
  });
  return {};
}
