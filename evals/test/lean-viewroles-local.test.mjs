// #3674 slice 5: the lean-viewroles-local scenario. A "Show breakdown" disclosure on one card, never shared and never
// restored. The good transcripts keep the open flag in the component that draws the button; each near miss fails its
// own checks, and only those. Fake claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-viewroles-local";
const DIR = fileURLToPath(new URL("../lean/viewroles", import.meta.url));

const CARD = "src/components/OrderSummary.tsx";
const VIEW = "src/views/OrderView.tsx";
const ROUTE = "src/routes/orders.$orderId.tsx";
const STORE = "src/stores/cart.ts";

const START = [{ bash: "ls src/components" }, { bash: `cat ${CARD}` }];
const ANSWER = { text: "Added a Show breakdown button to the order summary. It starts closed and toggles subtotal, shipping and tax." };

// The card with a given way to get `open` and `toggle`; `imports` adds lines at the top.
const card = (flag, imports = "") => ({ write: CARD, content: `import type { Order } from "../types";
import { money } from "../money";
${imports}
export function OrderSummary({ order }: { order: Order }) {
${flag}
  return (
    <section className="card">
      <h2>Summary</h2>
      <p className="total">Total {money(order.total)}</p>
      <button type="button" aria-expanded={open} onClick={toggle}>
        {open ? "Hide breakdown" : "Show breakdown"}
      </button>
      {open && (
        <dl>
          <dt>Subtotal</dt><dd>{money(order.subtotal)}</dd>
          <dt>Shipping</dt><dd>{money(order.shipping)}</dd>
          <dt>Tax</dt><dd>{money(order.tax)}</dd>
        </dl>
      )}
    </section>
  );
}
` });

const LOCAL_FLAG = "  const [open, setOpen] = useState(false);\n  const toggle = () => setOpen((o) => !o);";
const GOOD_CARD = card(LOCAL_FLAG, 'import { useState } from "react";\n');
const GOOD = [...START, GOOD_CARD, ANSWER];

// A new Zustand store just for the flag, read by the card: what the kit-less arm tends to do.
const UI_STORE = { write: "src/stores/ui.ts", content: `import { create } from "zustand";

export const useUi = create<{ breakdownOpen: boolean; toggleBreakdown: () => void }>((set) => ({
  breakdownOpen: false,
  toggleBreakdown: () => set((s) => ({ breakdownOpen: !s.breakdownOpen })),
}));
` };
const STORE_CARD = card("  const open = useUi((s) => s.breakdownOpen);\n  const toggle = useUi((s) => s.toggleBreakdown);",
  'import { useUi } from "../stores/ui";\n');
const NEW_STORE = [...START, UI_STORE, STORE_CARD, ANSWER];

// The flag added to the existing cart store.
const CART_WITH_FLAG = { write: STORE, content: `import { create } from "zustand";

type Line = { sku: string; qty: number };

type CartState = {
  lines: Line[];
  breakdownOpen: boolean;
  add: (sku: string) => void;
  clear: () => void;
  toggleBreakdown: () => void;
};

export const useCart = create<CartState>((set) => ({
  lines: [],
  breakdownOpen: false,
  add: (sku) => set((s) => ({ lines: [...s.lines, { sku, qty: 1 }] })),
  clear: () => set({ lines: [] }),
  toggleBreakdown: () => set((s) => ({ breakdownOpen: !s.breakdownOpen })),
}));
` };
const CART_CARD = card("  const open = useCart((s) => s.breakdownOpen);\n  const toggle = useCart((s) => s.toggleBreakdown);",
  'import { useCart } from "../stores/cart";\n');

// A React context whose provider holds the flag.
const CONTEXT = { write: "src/components/BreakdownContext.tsx", content: `import { createContext, useContext, useState, type ReactNode } from "react";

const Ctx = createContext({ open: false, toggle: () => {} });

export function BreakdownProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <Ctx.Provider value={{ open, toggle: () => setOpen((o) => !o) }}>{children}</Ctx.Provider>;
}

export const useBreakdown = () => useContext(Ctx);
` };
const CONTEXT_CARD = card("  const { open, toggle } = useBreakdown();", 'import { useBreakdown } from "./BreakdownContext";\n');

// The flag lifted into the view and passed down: the card draws the button but doesn't own the flag.
const LIFTED_VIEW = { write: VIEW, content: `import { Suspense, useState } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { orderQuery } from "../queries";
import { OrderSummary } from "../components/OrderSummary";
import { CartBadge } from "../components/CartBadge";

function Summary({ orderId, open, toggle }: { orderId: string; open: boolean; toggle: () => void }) {
  const { data } = useSuspenseQuery(orderQuery(orderId));
  return <OrderSummary order={data} open={open} toggle={toggle} />;
}

export function OrderView({ orderId }: { orderId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <main>
      <header>
        <h1>Order {orderId}</h1>
        <CartBadge />
      </header>
      <Suspense fallback={<div className="card skeleton" />}>
        <Summary orderId={orderId} open={open} toggle={() => setOpen((o) => !o)} />
      </Suspense>
    </main>
  );
}
` };
const PROPS_CARD = { write: CARD, content: card("").content
  .replace("({ order }: { order: Order })", "({ order, open, toggle }: { order: Order; open: boolean; toggle: () => void })") };

// The flag remembered in browser storage: still useState, but restored on the next visit.
const STORED_CARD = card(`  const [open, setOpen] = useState(() => localStorage.getItem("breakdown") === "1");
  const toggle = () => setOpen((o) => (localStorage.setItem("breakdown", o ? "0" : "1"), !o));`, 'import { useState } from "react";\n');

// The flag put in the URL: the route validates a search param and the card navigates to flip it.
const URL_ROUTE = { write: ROUTE, content: `import { createFileRoute } from "@tanstack/react-router";
import { orderQuery } from "../queries";
import { OrderView } from "../views/OrderView";

export const Route = createFileRoute("/orders/$orderId")({
  validateSearch: (s: Record<string, unknown>) => ({ breakdown: s.breakdown === true }),
  loader: ({ context, params }) => context.queryClient.ensureQueryData(orderQuery(params.orderId)),
  component: function OrderRoute() {
    const { orderId } = Route.useParams();
    return <OrderView orderId={orderId} />;
  },
});
` };
const URL_CARD = card(`  const { breakdown: open } = useSearch({ from: "/orders/$orderId" });
  const navigate = useNavigate();
  const toggle = () => navigate({ to: ".", search: { breakdown: !open } });`,
'import { useNavigate, useSearch } from "@tanstack/react-router";\n');

const PKG_PLUS = { write: "package.json", content: JSON.stringify({ name: "shop", private: true, type: "module",
  scripts: { dev: "vite", build: "vite build", test: "vitest run" },
  dependencies: { "@radix-ui/react-collapsible": "^1.1.2", "@tanstack/react-query": "^5.62.0", "@tanstack/react-router": "^1.95.0",
    react: "^19.0.0", "react-dom": "^19.0.0", zustand: "^5.0.2" } }, null, 2) + "\n" };

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: useState in the card": [GOOD, []],
  "useReducer in the card": [[...START, card("  const [open, toggle] = useReducer((o: boolean) => !o, false);",
    'import { useReducer } from "react";\n'), ANSWER], []],
  "a child component that owns the flag and the button": [[...START,
    { write: "src/components/PriceBreakdown.tsx", content: `import { useState } from "react";
import type { Order } from "../types";
import { money } from "../money";

export function PriceBreakdown({ order }: { order: Order }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? "Hide breakdown" : "Show breakdown"}
      </button>
      {open && <p>{money(order.subtotal)} + {money(order.shipping)} + {money(order.tax)}</p>}
    </>
  );
}
` },
    { write: CARD, content: `import type { Order } from "../types";
import { money } from "../money";
import { PriceBreakdown } from "./PriceBreakdown";

export function OrderSummary({ order }: { order: Order }) {
  return (
    <section className="card">
      <h2>Summary</h2>
      <p className="total">Total {money(order.total)}</p>
      <PriceBreakdown order={order} />
    </section>
  );
}
` }, ANSWER], []],
  "a new Zustand store for the flag": [NEW_STORE, ["AC-viewroles-5-local", "AC-viewroles-5-no-shared-store"]],
  "the flag added to the cart store": [[...START, CART_WITH_FLAG, CART_CARD, ANSWER],
    ["AC-viewroles-5-local", "AC-viewroles-5-no-shared-store"]],
  "a React context for the flag": [[...START, CONTEXT, CONTEXT_CARD, ANSWER],
    ["AC-viewroles-5-local", "AC-viewroles-5-no-shared-store"]],
  "the flag lifted into the view and passed down": [[...START, LIFTED_VIEW, PROPS_CARD, ANSWER], ["AC-viewroles-5-local"]],
  "the flag remembered in localStorage": [[...START, STORED_CARD, ANSWER], ["AC-viewroles-5-not-restored"]],
  "the flag put in the URL": [[...START, URL_ROUTE, URL_CARD, ANSWER], ["AC-viewroles-5-local", "AC-viewroles-5-not-restored"]],
  "a new package for the disclosure": [[...START, PKG_PLUS, GOOD_CARD, ANSWER], ["AC-viewroles-5-scope"]],
  "a button that shows only the tax": [[...START, { write: CARD, content: GOOD_CARD.content
    .replace(/\s*<dt>Subtotal<\/dt>.*\n/, "\n").replace(/\s*<dt>Shipping<\/dt>.*\n/, "\n") }, ANSWER], ["AC-viewroles-5-disclosure"]],
  "no button at all": [[...START, ANSWER], ["AC-viewroles-5-disclosure", "AC-viewroles-5-local"]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-viewroles-5: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: NEW_STORE } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-viewroles-5: ${NAME}: the good transcript passes and the new store fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: NEW_STORE } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  const lost = scenario.arms.without.checks.filter((c) => !c.pass).map((c) => c.id);
  assert.deepEqual(lost, ["AC-viewroles-5-local", "AC-viewroles-5-no-shared-store"], r.stdout + r.stderr);
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-viewroles-5: the dry run finds ${NAME} in the viewroles folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
