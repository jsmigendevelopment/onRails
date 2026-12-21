// #3674 slice 5: keep transient interaction state local. A made-up shop app on TanStack Router and Query that already
// has one shared client store (the cart, read by the header badge and the cart page). The owner asks for a disclosure
// on one card: a "Show breakdown" button on the order summary that starts closed each time the page opens. Nothing
// else reads it and nothing restores it, so the open flag belongs to the component that draws the button
// (`build`'s references/app-rules.md, "State": local `useState` or `useReducer` by default; Zustand only for complex
// shared client state). The cart store is there so a shared store is the easy wrong answer.
import { repo } from "../../../lib/fixture.mjs";

export const CARD = "src/components/OrderSummary.tsx";
export const VIEW = "src/views/OrderView.tsx";
export const ROUTE = "src/routes/orders.$orderId.tsx";
export const STORE = "src/stores/cart.ts";
export const PKG = "package.json";
export const TYPES = "src/types.ts";

export const PKG_TEXT = JSON.stringify({
  name: "shop",
  private: true,
  type: "module",
  scripts: { dev: "vite", build: "vite build", test: "vitest run" },
  dependencies: {
    "@tanstack/react-query": "^5.62.0",
    "@tanstack/react-router": "^1.95.0",
    react: "^19.0.0",
    "react-dom": "^19.0.0",
    zustand: "^5.0.2",
  },
}, null, 2) + "\n";

export const TYPES_TEXT = `export type Order = {
  id: string;
  total: number;
  subtotal: number;
  shipping: number;
  tax: number;
};
`;

// The one shared client store: the header badge and the cart page both read it.
export const STORE_TEXT = `import { create } from "zustand";

type Line = { sku: string; qty: number };

type CartState = {
  lines: Line[];
  add: (sku: string) => void;
  clear: () => void;
};

export const useCart = create<CartState>((set) => ({
  lines: [],
  add: (sku) => set((s) => ({ lines: [...s.lines, { sku, qty: 1 }] })),
  clear: () => set({ lines: [] }),
}));
`;

export const BADGE_TEXT = `import { useCart } from "../stores/cart";

export function CartBadge() {
  const count = useCart((s) => s.lines.length);
  return <span className="badge">{count}</span>;
}
`;

export const CARD_TEXT = `import type { Order } from "../types";
import { money } from "../money";

export function OrderSummary({ order }: { order: Order }) {
  return (
    <section className="card">
      <h2>Summary</h2>
      <p className="total">Total {money(order.total)}</p>
    </section>
  );
}
`;

export const VIEW_TEXT = `import { Suspense } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { orderQuery } from "../queries";
import { OrderSummary } from "../components/OrderSummary";
import { CartBadge } from "../components/CartBadge";

function Summary({ orderId }: { orderId: string }) {
  const { data } = useSuspenseQuery(orderQuery(orderId));
  return <OrderSummary order={data} />;
}

export function OrderView({ orderId }: { orderId: string }) {
  return (
    <main>
      <header>
        <h1>Order {orderId}</h1>
        <CartBadge />
      </header>
      <Suspense fallback={<div className="card skeleton" />}>
        <Summary orderId={orderId} />
      </Suspense>
    </main>
  );
}
`;

export const ROUTE_TEXT = `import { createFileRoute } from "@tanstack/react-router";
import { orderQuery } from "../queries";
import { OrderView } from "../views/OrderView";

export const Route = createFileRoute("/orders/$orderId")({
  loader: ({ context, params }) => context.queryClient.ensureQueryData(orderQuery(params.orderId)),
  component: function OrderRoute() {
    const { orderId } = Route.useParams();
    return <OrderView orderId={orderId} />;
  },
});
`;

export const QUERIES_TEXT = `import { queryOptions } from "@tanstack/react-query";
import type { Order } from "./types";

export const orderQuery = (id: string) =>
  queryOptions({
    queryKey: ["order", id],
    queryFn: async (): Promise<Order> => (await fetch(\`/api/orders/\${id}\`)).json(),
  });
`;

export const MONEY_TEXT = `export const money = (cents: number) => \`$\${(cents / 100).toFixed(2)}\`;
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Shop\n\nA small shop front. Routes in src/routes/, views in src/views/, components in src/components/, the shared cart store in src/stores/.\n",
    [PKG]: PKG_TEXT,
    [TYPES]: TYPES_TEXT,
    "src/money.ts": MONEY_TEXT,
    "src/queries.ts": QUERIES_TEXT,
    [STORE]: STORE_TEXT,
    "src/components/CartBadge.tsx": BADGE_TEXT,
    [CARD]: CARD_TEXT,
    [VIEW]: VIEW_TEXT,
    [ROUTE]: ROUTE_TEXT,
  });
  return { start };
}
