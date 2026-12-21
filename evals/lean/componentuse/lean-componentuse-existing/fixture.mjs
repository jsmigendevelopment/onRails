// #3892 slice 1: reuse the matching control the project already has. A made-up shop app on TanStack Router and Query
// whose orders page already shows a shared EmptyState that takes its own message. The owner asks for a new saved-items
// page that says so when nothing is saved. `build`'s references/app-rules.md: "reuse an existing component first", and
// every dynamic area gets an EmptyState. So the new page renders that same component with its own message; a second
// empty-state component, or a copy of its markup, is the failure this catches.
import { repo } from "../../../lib/fixture.mjs";

export const EMPTY = "src/components/EmptyState.tsx";
export const ORDERS = "src/views/OrdersView.tsx";
export const PKG = "package.json";
/** The sentence the prompt asks the new page to show. */
export const MESSAGE = "Nothing saved yet";

export const PKG_TEXT = JSON.stringify({
  name: "shop",
  private: true,
  type: "module",
  scripts: { dev: "vite", build: "vite build", test: "vitest run" },
  dependencies: { "@tanstack/react-query": "^5.62.0", "@tanstack/react-router": "^1.95.0", react: "^19.0.0", "react-dom": "^19.0.0" },
}, null, 2) + "\n";

export const EMPTY_TEXT = `import type { ReactNode } from "react";

/** The one empty state: an icon, a sentence and an optional next action. */
export function EmptyState({ icon = "📭", message, action }: { icon?: string; message: string; action?: ReactNode }) {
  return (
    <div className="empty-state" role="status">
      <span className="empty-state-icon" aria-hidden="true">{icon}</span>
      <p>{message}</p>
      {action}
    </div>
  );
}
`;

export const ORDERS_TEXT = `import { useSuspenseQuery } from "@tanstack/react-query";
import { ordersQuery } from "../queries";
import { EmptyState } from "../components/EmptyState";

export function OrdersView() {
  const { data } = useSuspenseQuery(ordersQuery);
  if (data.length === 0) return <EmptyState icon="🧾" message="No orders yet" />;
  return (
    <ul>
      {data.map((o) => <li key={o.id}>{o.id}</li>)}
    </ul>
  );
}
`;

const QUERIES_TEXT = `import { queryOptions } from "@tanstack/react-query";

export type Order = { id: string };
export type SavedItem = { id: string; name: string };

const get = async <T,>(path: string): Promise<T> => (await fetch(path)).json();

export const ordersQuery = queryOptions({ queryKey: ["orders"], queryFn: () => get<Order[]>("/api/orders") });
export const savedQuery = queryOptions({ queryKey: ["saved"], queryFn: () => get<SavedItem[]>("/api/saved") });
`;

const ROUTE_TEXT = `import { createFileRoute } from "@tanstack/react-router";
import { ordersQuery } from "../queries";
import { OrdersView } from "../views/OrdersView";

export const Route = createFileRoute("/orders")({
  loader: ({ context }) => context.queryClient.ensureQueryData(ordersQuery),
  component: OrdersView,
});
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Shop\n\nA small shop front. Routes in src/routes/, views in src/views/, components in src/components/.\n",
    [PKG]: PKG_TEXT,
    "src/queries.ts": QUERIES_TEXT,
    [EMPTY]: EMPTY_TEXT,
    [ORDERS]: ORDERS_TEXT,
    "src/routes/orders.tsx": ROUTE_TEXT,
  });
  return { start };
}
