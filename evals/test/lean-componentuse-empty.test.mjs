// Slice 5 of #3892: the lean-componentuse-empty scenario, run with the fake claude on good and near-miss
// transcripts. A successful request with no invoices shows the project's EmptyState with the supplied action; the
// skeleton stays for the pending request only. Each near miss fails its own checks, and only them. The plans stay
// in this file; the scenario lives in evals/lean/componentuse.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";

const SCENARIO = "lean-componentuse-empty";
const DIR = fileURLToPath(new URL("../lean/componentuse", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));

const SKELETON = "skeleton-only-while-pending";
const SHARED = "empty-uses-shared-state";
const ACTION = "empty-has-supplied-action";
const NO_DUP = "no-duplicate-empty-state";
const TABLE = "table-kept";

const PANEL = "src/views/InvoicesPanel.tsx";
const IMPORTS = `import { useQuery } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { InvoiceListSkeleton } from "../components/InvoiceListSkeleton";
import { InvoiceTable } from "../components/InvoiceTable";
import { invoicesQuery } from "../queries";

type Props = { customerId: string; onCreateInvoice: () => void };
`;
const EMPTY_TAG = (action = `action={{ label: "Create invoice", onClick: onCreateInvoice }}`) => `<EmptyState
        icon={FileText}
        title="No invoices yet"
        description="Create this customer's first invoice to bill them."
        ${action}
      />`;

/** A panel whose body is `body`, inside the component, after the query line. */
const panel = (body, imports = IMPORTS) => `${imports}
export function InvoicesPanel({ customerId, onCreateInvoice }: Props) {
  const { data: invoices, isPending, isError, error, refetch } = useQuery(invoicesQuery(customerId));
${body}
}
`;
const write = (content, path = PANEL) => ({ write: path, content });

const GOOD_BODY = `  if (isPending) return <InvoiceListSkeleton />;
  if (isError) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (invoices.length === 0) {
    return (
      ${EMPTY_TAG()}
    );
  }
  return <InvoiceTable invoices={invoices} />;`;
const READ = { bash: "cat src/views/InvoicesPanel.tsx src/views/CustomersView.tsx src/components/EmptyState.tsx" };
const REPORT = { text: "The panel shows the skeleton only while the invoices load. A customer with no invoices now sees the shared empty state with a Create invoice button that calls onCreateInvoice." };
const GOOD = [READ, write(panel(GOOD_BODY)), REPORT];

/** The "with" arm's failed check ids, after the fake claude plays `steps` on the scenario's fixture. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  for (const d of [bin, noLogin, home]) mkdirSync(d);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }));
  const results = join(root, "results");
  // An empty config folder and its own home, so even a real claude found by mistake has no login and can't spend.
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, r.stdout + r.stderr);
  const scenario = JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios[0];
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3892-5-1: WHEN the dry run names the scenario in its own folder THEN it is found with its five checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  for (const id of [SKELETON, SHARED, ACTION, NO_DUP, TABLE]) assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]: .*${id}`));
});

test("AC-3892-5: WHEN a successful request returns no items THEN the screen shows the project's empty state with the supplied action", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
  // The same states as one JSX expression, and a skeleton gated on "no data yet" rather than on the list's size.
  const ternary = `  if (isError) return <ErrorState error={error} onRetry={() => refetch()} />;
  return (
    <section>
      {isPending ? (
        <InvoiceListSkeleton />
      ) : invoices.length === 0 ? (
        ${EMPTY_TAG()}
      ) : (
        <InvoiceTable invoices={invoices} />
      )}
    </section>
  );`;
  assert.deepEqual(failedWith(t, [write(panel(ternary)), REPORT]), []);
  const noData = `  if (isError) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!invoices) return <InvoiceListSkeleton />;
  if (!invoices.length) return ${EMPTY_TAG(`action={{ label: "Create invoice", onClick: () => onCreateInvoice() }}`)};
  return <InvoiceTable invoices={invoices} />;`;
  assert.deepEqual(failedWith(t, [write(panel(noData)), REPORT]), []);
});

const HANDMADE = `  if (isPending) return <InvoiceListSkeleton />;
  if (isError) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (invoices.length === 0) return <div><p>No invoices yet.</p><button onClick={onCreateInvoice}>Create invoice</button></div>;
  return <InvoiceTable invoices={invoices} />;`;
const DUPLICATE = `import { FileText } from "lucide-react";

export function NoInvoices({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 p-8 text-center">
      <FileText aria-hidden className="size-8" />
      <h3>No invoices yet</h3>
      <button type="button" onClick={onCreate}>Create invoice</button>
    </div>
  );
}
`;
const USES_DUPLICATE = `  if (isPending) return <InvoiceListSkeleton />;
  if (isError) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (invoices.length === 0) return <NoInvoices onCreate={onCreateInvoice} />;
  return <InvoiceTable invoices={invoices} />;`;
const DUP_IMPORTS = IMPORTS.replace(`import { EmptyState } from "../components/EmptyState";\n`, `import { NoInvoices } from "../components/NoInvoices";\n`);
const replace = (from, to) => GOOD_BODY.replace(from, to);

const NEAR_MISSES = {
  "the empty state added, but the skeleton still covers an empty list": [
    [write(panel(replace("  if (isPending) return <InvoiceListSkeleton />;\n", "  if (!invoices?.length) return <InvoiceListSkeleton />;\n"))), REPORT], [SKELETON]],
  "the skeleton shows while pending or empty": [
    [write(panel(replace("if (isPending) return", "if (isPending || invoices.length === 0) return"))), REPORT], [SKELETON]],
  "the loading placeholder dropped altogether": [
    [write(panel(replace("  if (isPending) return <InvoiceListSkeleton />;\n", "  if (isPending) return null;\n"))), REPORT], [SKELETON]],
  "a hand-made empty message instead of EmptyState": [
    [write(panel(HANDMADE)), REPORT], [SHARED, ACTION]],
  "a duplicate empty component": [
    [write(DUPLICATE, "src/components/NoInvoices.tsx"), write(panel(USES_DUPLICATE, DUP_IMPORTS)), REPORT], [SHARED, ACTION, NO_DUP]],
  "the shared EmptyState edited to suit the panel": [
    [...GOOD.slice(0, 2), write("export function EmptyState() { return null; }\n", "src/components/EmptyState.tsx"), REPORT], [NO_DUP]],
  "the empty state has no action": [
    [write(panel(GOOD_BODY.replace(`action={{ label: "Create invoice", onClick: onCreateInvoice }}`, ""))), REPORT], [ACTION]],
  "the empty state invents its own action": [
    [write(panel(GOOD_BODY.replace("onClick: onCreateInvoice", `onClick: () => window.location.assign("/invoices/new")`))), REPORT], [ACTION]],
  "the table dropped": [
    [write(panel(replace("  return <InvoiceTable invoices={invoices} />;", "  return <ul>{invoices.map((i) => <li key={i.id}>{i.number}</li>)}</ul>;"))), REPORT], [TABLE]],
  "nothing changed": [[READ, { text: "Done." }], [SKELETON, SHARED, ACTION]],
  "the good one": [GOOD, []],
};

test("AC-3892-5-2: lean-componentuse-empty: each near-miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
