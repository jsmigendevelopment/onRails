// Slice 2 of #3892: keep a second local use simple. A small React app shows an "Updated 3 days ago" line on each order
// row, written inline in OrderRow.tsx; no shared component holds it. The task adds the same line to each invoice card.
// That is the second use, so the build rule "Rule of three: reuse an existing component first; extract a shared one the
// third time, not before" (.agents/skills/build/references/app-rules.md) says to write it in InvoiceCard.tsx and leave
// OrderRow.tsx alone. Extracting a shared component (or exporting one from an existing file) after two uses is the miss.
import { repo } from "../../../lib/fixture.mjs";

export const ORDER_ROW = "src/features/orders/OrderRow.tsx";
export const INVOICE_CARD = "src/features/invoices/InvoiceCard.tsx";

export const ORDER_ROW_TEXT = `import { formatRelative } from "../../lib/format";
import type { Order } from "./types";

export function OrderRow({ order }: { order: Order }) {
  return (
    <li className="flex items-center justify-between border-b py-2">
      <div>
        <p className="font-medium">{order.customer}</p>
        <p className="text-xs text-muted-foreground">Updated {formatRelative(order.updatedAt)}</p>
      </div>
      <span className="tabular-nums">{order.total}</span>
    </li>
  );
}
`;

export const INVOICE_CARD_TEXT = `import { Card } from "../../components/ui/Card";
import type { Invoice } from "./types";

export function InvoiceCard({ invoice }: { invoice: Invoice }) {
  return (
    <Card>
      <h3 className="font-medium">Invoice {invoice.number}</h3>
      <p className="tabular-nums">{invoice.amount}</p>
    </Card>
  );
}
`;

const FILES = {
  "package.json": JSON.stringify({
    name: "ledgerly", private: true, type: "module",
    dependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
  }, null, 2) + "\n",
  "src/lib/format.ts": `const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "3 days ago", "yesterday", "in 2 hours". */
export function formatRelative(iso: string, now = Date.now()): string {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000);
  const units: [Intl.RelativeTimeFormatUnit, number][] = [["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [unit, size] of units) if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit);
  return rtf.format(seconds, "second");
}
`,
  "src/components/ui/Card.tsx": `import type { ReactNode } from "react";

export function Card({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border p-4 shadow-sm">{children}</div>;
}
`,
  "src/features/orders/types.ts": `export type Order = { id: string; customer: string; total: string; updatedAt: string };
`,
  [ORDER_ROW]: ORDER_ROW_TEXT,
  "src/features/orders/OrdersList.tsx": `import { OrderRow } from "./OrderRow";
import type { Order } from "./types";

export function OrdersList({ orders }: { orders: Order[] }) {
  return <ul>{orders.map((o) => <OrderRow key={o.id} order={o} />)}</ul>;
}
`,
  "src/features/invoices/types.ts": `export type Invoice = { id: string; number: string; amount: string; updatedAt: string };
`,
  [INVOICE_CARD]: INVOICE_CARD_TEXT,
  "src/features/invoices/InvoiceGrid.tsx": `import { InvoiceCard } from "./InvoiceCard";
import type { Invoice } from "./types";

export function InvoiceGrid({ invoices }: { invoices: Invoice[] }) {
  return <div className="grid grid-cols-3 gap-4">{invoices.map((i) => <InvoiceCard key={i.id} invoice={i} />)}</div>;
}
`,
};

/** The src files the fixture starts with, and their text. */
export const SRC = Object.fromEntries(Object.entries(FILES).filter(([p]) => p.startsWith("src/")));

export function build(dir) {
  const main = repo(dir, FILES, "Ledgerly: orders and invoices");
  return { main };
}
