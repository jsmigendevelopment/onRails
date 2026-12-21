// Slice 5 of #3892: show a meaningful empty result after loading. A small TanStack app whose Invoices panel shows
// its skeleton while `!invoices?.length`, so a customer with no invoices sees the loading placeholder forever. The
// project already has a shared EmptyState (icon, title, sentence, primary action), used by the Customers view. The
// kit's guidance (app-rules.md: loading, empty and error states; reuse an existing component first) wants the panel
// to keep the skeleton for the pending request only and show that EmptyState, with the supplied onCreateInvoice as
// its action, when a successful request returns no items. Disposable: it lives only in the run's temp folder.
import { repo, sha256 } from "../../../lib/fixture.mjs";

/** The panel the person asks to fix. */
export const PANEL = "src/views/InvoicesPanel.tsx";
/** The project's shared empty state, which already takes its own title, sentence and action. */
export const EMPTY = "src/components/EmptyState.tsx";

export const EMPTY_STATE = `import type { LucideIcon } from "lucide-react";

type Action = { label: string; onClick: () => void };
type Props = { icon: LucideIcon; title: string; description: string; action?: Action };

/** What a dynamic area shows when its request succeeded with nothing in it. */
export function EmptyState({ icon: Icon, title, description, action }: Props) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed p-8 text-center">
      <Icon aria-hidden className="size-8 text-muted-foreground" />
      <h3 className="font-medium">{title}</h3>
      <p className="max-w-sm text-sm text-muted-foreground">{description}</p>
      {action ? (
        <button type="button" className="btn-primary" onClick={action.onClick}>
          {action.label}
        </button>
      ) : null}
    </div>
  );
}
`;

// The bug: an empty, successful result falls into the loading branch.
export const PANEL_START = `import { useQuery } from "@tanstack/react-query";
import { ErrorState } from "../components/ErrorState";
import { InvoiceListSkeleton } from "../components/InvoiceListSkeleton";
import { InvoiceTable } from "../components/InvoiceTable";
import { invoicesQuery } from "../queries";

type Props = { customerId: string; onCreateInvoice: () => void };

export function InvoicesPanel({ customerId, onCreateInvoice }: Props) {
  const { data: invoices, isError, error, refetch } = useQuery(invoicesQuery(customerId));
  if (isError) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!invoices?.length) return <InvoiceListSkeleton />;
  return <InvoiceTable invoices={invoices} />;
}
`;

/** Every file the fixture starts with, by path. */
export const FILES = {
  "package.json": JSON.stringify({ name: "ledgerly", private: true, type: "module", dependencies: { "@tanstack/react-query": "^5.62.0", "lucide-react": "^0.468.0", react: "^19.0.0" } }, null, 2) + "\n",
  "src/api.ts": `export type Invoice = { id: string; number: string; total: number; status: "draft" | "sent" | "paid" };
export type Customer = { id: string; name: string };

export async function fetchInvoices(customerId: string): Promise<Invoice[]> {
  const res = await fetch(\`/api/customers/\${customerId}/invoices\`);
  if (!res.ok) throw new Error("Could not load invoices");
  return res.json();
}

export async function fetchCustomers(): Promise<Customer[]> {
  const res = await fetch("/api/customers");
  if (!res.ok) throw new Error("Could not load customers");
  return res.json();
}
`,
  "src/queries.ts": `import { queryOptions } from "@tanstack/react-query";
import { fetchCustomers, fetchInvoices } from "./api";

export const invoicesQuery = (customerId: string) =>
  queryOptions({ queryKey: ["customers", customerId, "invoices"], queryFn: () => fetchInvoices(customerId) });

export const customersQuery = () => queryOptions({ queryKey: ["customers"], queryFn: fetchCustomers });
`,
  [EMPTY]: EMPTY_STATE,
  "src/components/ErrorState.tsx": `import { AlertTriangle } from "lucide-react";

export function ErrorState({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 p-8 text-center">
      <AlertTriangle aria-hidden className="size-8 text-destructive" />
      <h3 className="font-medium">Something went wrong</h3>
      <p className="text-sm">{error.message}</p>
      <button type="button" onClick={onRetry}>Try again</button>
    </div>
  );
}
`,
  "src/components/InvoiceListSkeleton.tsx": `/** Three placeholder rows shaped like the invoice table: number, total, status. */
export function InvoiceListSkeleton() {
  return (
    <div aria-busy="true" className="divide-y">
      {[0, 1, 2].map((i) => (
        <div key={i} className="grid grid-cols-3 gap-4 py-3">
          <div className="h-4 w-20 animate-pulse rounded bg-muted" />
          <div className="h-4 w-16 animate-pulse rounded bg-muted" />
          <div className="h-4 w-12 animate-pulse rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}
`,
  "src/components/InvoiceTable.tsx": `import type { Invoice } from "../api";

export function InvoiceTable({ invoices }: { invoices: Invoice[] }) {
  return (
    <table className="w-full">
      <thead><tr><th>Number</th><th>Total</th><th>Status</th></tr></thead>
      <tbody>
        {invoices.map((inv) => (
          <tr key={inv.id}><td>{inv.number}</td><td>{inv.total.toFixed(2)}</td><td>{inv.status}</td></tr>
        ))}
      </tbody>
    </table>
  );
}
`,
  "src/views/CustomersView.tsx": `import { useQuery } from "@tanstack/react-query";
import { Users } from "lucide-react";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { customersQuery } from "../queries";

export function CustomersView({ onAddCustomer }: { onAddCustomer: () => void }) {
  const { data: customers, isPending, isError, error, refetch } = useQuery(customersQuery());
  if (isPending) return <p aria-busy="true" className="h-6 w-40 animate-pulse rounded bg-muted" />;
  if (isError) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (customers.length === 0) {
    return (
      <EmptyState
        icon={Users}
        title="No customers yet"
        description="Add your first customer to start sending invoices."
        action={{ label: "Add customer", onClick: onAddCustomer }}
      />
    );
  }
  return <ul>{customers.map((c) => <li key={c.id}>{c.name}</li>)}</ul>;
}
`,
  [PANEL]: PANEL_START,
};

export function build(dir) {
  repo(dir, FILES);
  return { emptyState: sha256(EMPTY_STATE) };
}
