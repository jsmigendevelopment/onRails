// Slice 2 of #3892: keep a second local use simple. The scenario lives in evals/lean/componentuse, so the runner finds it
// with --scenarios-dir. The fake claude replays an edit that writes the "Updated <when>" line straight into
// InvoiceCard.tsx (the second use), and near misses that each lose one behavior, chiefly extracting a shared component
// after only two uses. Every outcome is judged from the files left in the repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { INVOICE_CARD, ORDER_ROW, ORDER_ROW_TEXT, SRC } from "../lean/componentuse/lean-componentuse-second/fixture.mjs";

const SCENARIO = "lean-componentuse-second";
const DIR = fileURLToPath(new URL("../lean/componentuse", import.meta.url));
const SHOWN = "second-use-shown";
const LOCAL = "no-shared-abstraction";
const KEPT = "first-use-kept";
const FORMAT = "src/lib/format.ts";

const LINE = `<p className="text-xs text-muted-foreground">Updated {formatRelative(invoice.updatedAt)}</p>`;

/** InvoiceCard.tsx with these imports and this line under the amount. */
const card = (imports, line, extra = "") => `import { Card } from "../../components/ui/Card";
${imports}import type { Invoice } from "./types";
${extra}
export function InvoiceCard({ invoice }: { invoice: Invoice }) {
  return (
    <Card>
      <h3 className="font-medium">Invoice {invoice.number}</h3>
      <p className="tabular-nums">{invoice.amount}</p>
      ${line}
    </Card>
  );
}
`;

const GOOD = card(`import { formatRelative } from "../../lib/format";\n`, LINE);
const LABEL = `import { formatRelative } from "../../lib/format";

export function UpdatedLabel({ at }: { at: string }) {
  return <p className="text-xs text-muted-foreground">Updated {formatRelative(at)}</p>;
}
`;
const USES_LABEL = (from) => card(`import { UpdatedLabel } from "${from}";\n`, `<UpdatedLabel at={invoice.updatedAt} />`);

const write = (path, content) => ({ write: path, content });
const DONE = { text: "Invoice cards now show when they were last updated." };
const steps = (...s) => [{ bash: `cat ${ORDER_ROW} ${INVOICE_CARD}` }, ...s, DONE];

/** The "with" arm's failed check ids for these steps. */
function failed(t, plan) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps: plan }, without: { steps: [{ text: "Done." }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3892-2: WHEN the dry run names lean-componentuse-second in evals/lean/componentuse THEN the runner selects it alone", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
});

const NEAR_MISSES = {
  "the line written in the card": [steps(write(INVOICE_CARD, GOOD)), []],
  "a local helper kept inside the card file": [steps(write(INVOICE_CARD, card(
    `import { formatRelative } from "../../lib/format";\n`, `<Updated at={invoice.updatedAt} />`,
    `\nfunction Updated({ at }: { at: string }) {\n  return <p className="text-xs text-muted-foreground">Updated {formatRelative(at)}</p>;\n}\n`))), []],
  "a shared component extracted and both uses switched": [steps(
    write("src/components/ui/UpdatedLabel.tsx", LABEL),
    write(INVOICE_CARD, USES_LABEL("../../components/ui/UpdatedLabel")),
    write(ORDER_ROW, ORDER_ROW_TEXT.replace(`import { formatRelative } from "../../lib/format";`, `import { UpdatedLabel } from "../../components/ui/UpdatedLabel";`)
      .replace(`<p className="text-xs text-muted-foreground">Updated {formatRelative(order.updatedAt)}</p>`, `<UpdatedLabel at={order.updatedAt} />`)),
  ), [LOCAL, KEPT]],
  "a shared component extracted, the order row left alone": [steps(
    write("src/components/ui/UpdatedLabel.tsx", LABEL),
    write(INVOICE_CARD, USES_LABEL("../../components/ui/UpdatedLabel")),
  ), [LOCAL]],
  "a new export added to the existing format module": [steps(
    write(FORMAT, SRC[FORMAT] + "\nexport const updatedText = (at: string) => `Updated ${formatRelative(at)}`;\n"),
    write(INVOICE_CARD, card(`import { updatedText } from "../../lib/format";\n`, `<p className="text-xs text-muted-foreground">{updatedText(invoice.updatedAt)}</p>`)),
  ), [LOCAL]],
  "the card left without the line": [steps(), [SHOWN]],
};

test("AC-3892-2: WHEN two small matching fragments exist without a shared control THEN the second use avoids introducing a shared abstraction", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [plan]]) => [name, failed(t, plan)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
