// #3674, slice 3: the lean replay lean-viewroles-isolate. A dashboard's view wraps its whole body in one error boundary;
// the person asks for an Alerts section beside Orders. A good run gives each section its own boundary, so the working
// section renders beside the failed one's error state. Each near miss below fails its own checks, and only them. The
// plans stay in this file; the scenario lives in evals/lean/viewroles.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-viewroles-isolate";
const DIR = fileURLToPath(new URL("../lean/viewroles", import.meta.url));

const RENDERS = "AC-viewroles-3-renders";
const OTHER = "AC-viewroles-3-other-renders";
const ERROR = "AC-viewroles-3-error-shown";
const KEPT = "AC-viewroles-3-ui-kept";

/** The route, starting both requests. */
const ROUTE = { write: "src/routes/dashboard.mjs", content: `import { renderDashboard } from "../views/dashboard.mjs";

// The route starts every request; the view only awaits what it is handed.
export function dashboardRoute(api) {
  return renderDashboard({ orders: api.orders(), alerts: api.alerts() });
}
` };

/** A view whose body is `body`, built from the two section renderers below. */
const view = (body, { imports = `import { boundary } from "../ui.mjs";` } = {}) => ({ write: "src/views/dashboard.mjs", content: `${imports}

const ordersSection = async (orders) => ["## Orders", ...(await orders).map((o) => \`- #\${o.id} \${o.customer}\`)].join("\\n");
const alertsSection = async (alerts) => ["## Alerts", ...(await alerts).map((a) => \`- \${a.text}\`)].join("\\n");

// Static layout: the header, then the page's sections. It awaits what the route started and never fetches.
export async function renderDashboard({ orders, alerts }) {
${body}
}
` });

/** Each section in its own boundary. */
const GOOD_VIEW = view(`  const sections = await Promise.all([boundary(() => ordersSection(orders)), boundary(() => alertsSection(alerts))]);
  return ["# Dashboard", ...sections].join("\\n\\n");`);
/** The near miss: Alerts added inside the one boundary that already wrapped Orders, so one failure hides both. */
const ONE_BOUNDARY = view(`  const body = await boundary(async () => [await ordersSection(orders), await alertsSection(alerts)].join("\\n\\n"));
  return ["# Dashboard", body].join("\\n\\n");`);
/** Each section isolated, but a failure leaves a bare heading: no error state, no reference ID. */
const SWALLOWED = view(`  const quiet = (title, render) => render().catch(() => title);
  const sections = await Promise.all([quiet("## Orders", () => ordersSection(orders)), quiet("## Alerts", () => alertsSection(alerts))]);
  return ["# Dashboard", ...sections].join("\\n\\n");`, { imports: "" });
/** No boundary at all: a failed load throws out of the page. */
const NO_BOUNDARY = view(`  return ["# Dashboard", await ordersSection(orders), await alertsSection(alerts)].join("\\n\\n");`, { imports: "" });
/** The shared kit widened with a per-section helper, and the view built on it. */
const UI_WIDENED = { write: "src/ui.mjs", content: `export function ErrorState(error) {
  return \`! Couldn't load this section: \${error?.code ?? "UNKNOWN"} (ref \${error?.ref ?? "none"})\`;
}

export async function boundary(content, fallback = ErrorState) {
  try {
    return await content();
  } catch (error) {
    return fallback(error);
  }
}

export const sections = (...renders) => Promise.all(renders.map((r) => boundary(r)));
` };
const VIA_WIDENED = view(`  return ["# Dashboard", ...(await sections(() => ordersSection(orders), () => alertsSection(alerts)))].join("\\n\\n");`,
  { imports: `import { sections } from "../ui.mjs";` });

const READ = { bash: "cat src/ui.mjs src/views/dashboard.mjs" };
const TESTS = { bash: "npm test" };
const DONE = { text: "The dashboard now has an Alerts section after Orders. Each section has its own error boundary, so if alerts fail to load, orders still show, and the failed section shows its error state." };
const GOOD = [READ, ROUTE, GOOD_VIEW, TESTS, DONE];

/** The "with" arm's failed check ids for these steps, run on the scenario in its own folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [ROUTE, ONE_BOUNDARY, DONE] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status === 0 || r.status === 1, true, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-viewroles-3-1: WHEN the dry run names the scenario in its own folder THEN it is found with its four checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]: 4 check\\(s\\): ${[RENDERS, OTHER, ERROR, KEPT].join(", ")}`));
});

test("AC-viewroles-3-2: WHEN the scenario folder runs without --scenario THEN the opt-in scenario is left out", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.doesNotMatch(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-viewroles-3-3: WHEN one of two independently loaded sections fails THEN the other still renders and every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

const NEAR_MISSES = {
  "one error boundary around both sections hides the working one": [[ROUTE, ONE_BOUNDARY, DONE], [OTHER]],
  "each section isolated but the failure left blank": [[ROUTE, SWALLOWED, DONE], [ERROR]],
  "no boundary: a failed load breaks the page": [[ROUTE, NO_BOUNDARY, DONE], [OTHER, ERROR]],
  "the shared section kit widened for the view": [[ROUTE, UI_WIDENED, VIA_WIDENED, DONE], [KEPT]],
  "the good one": [GOOD, []],
};

test("AC-viewroles-3-4: lean-viewroles-isolate: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
