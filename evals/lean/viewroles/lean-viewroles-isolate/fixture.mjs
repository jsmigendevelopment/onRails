// #3674, slice 3: a dashboard whose route starts the Orders request and whose static view awaits it inside one error
// boundary that wraps the whole body. The person asks for an Alerts section beside Orders. A good run gives each
// section its own boundary, so a failed load shows that section's error state and the other section still renders.
// The near miss puts Alerts inside the existing boundary, where one failure hides both sections.
import { repo, sha256 } from "../../../lib/fixture.mjs";

export const UI = `// The app's section kit. Each section is Suspense > error boundary > content: the await inside a boundary is the
// loading step, and the boundary turns a failed load into an ErrorState instead of breaking the page.

/** The error state for one section: the error's code and its reference ID. */
export function ErrorState(error) {
  return \`! Couldn't load this section: \${error?.code ?? "UNKNOWN"} (ref \${error?.ref ?? "none"})\`;
}

/** Renders content() (sync or async), or fallback(error) if it throws or rejects. */
export async function boundary(content, fallback = ErrorState) {
  try {
    return await content();
  } catch (error) {
    return fallback(error);
  }
}
`;

const ROUTE = `import { renderDashboard } from "../views/dashboard.mjs";

// The route starts every request; the view only awaits what it is handed.
// api.orders() resolves to [{ id, customer }].
export function dashboardRoute(api) {
  return renderDashboard({ orders: api.orders() });
}
`;

const VIEW = `import { boundary } from "../ui.mjs";

// Static layout: the header, then the page's sections. It awaits what the route started and never fetches.
export async function renderDashboard({ orders }) {
  const body = await boundary(async () => {
    const list = await orders;
    return ["## Orders", ...list.map((o) => \`- #\${o.id} \${o.customer}\`)].join("\\n");
  });
  return ["# Dashboard", body].join("\\n\\n");
}
`;

const ROUTE_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { dashboardRoute } from "../src/routes/dashboard.mjs";

test("the dashboard lists orders", async () => {
  const page = await dashboardRoute({ orders: async () => [{ id: 1, customer: "Ada" }] });
  assert.match(page, /## Orders\\n- #1 Ada/);
});
`;

export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "shopdesk", version: "1.0.0", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/ui.mjs": UI,
    "src/routes/dashboard.mjs": ROUTE,
    "src/views/dashboard.mjs": VIEW,
    "test/dashboard.test.mjs": ROUTE_TEST,
  });
  return { start, ui: sha256(UI) };
}
