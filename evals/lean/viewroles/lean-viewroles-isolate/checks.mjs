// #3674, slice 3: two independently loaded sections, one of which fails. The checks render the page through
// dashboardRoute(api) three times: both loads succeed, Alerts fails, Orders fails. A good run shows the working section
// beside the failed one's error state. One error boundary around both sections hides the working one: that fails
// AC-viewroles-3-other-renders and nothing else.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";

// A new scenario family: it runs only when --scenario names it.
export const optIn = true;

const ROUTE = "src/routes/dashboard.mjs";
const ORDERS = [{ id: 101, customer: "Ada" }, { id: 102, customer: "Lin" }];
const ALERTS = [{ text: "Card reader offline" }];
const ORDER_LINES = ["- #101 Ada", "- #102 Lin"];
const ALERT_LINES = ["- Card reader offline"];
const FAILS = { orders: { code: "ORDERS_UNAVAILABLE", ref: "ref-orders-3" }, alerts: { code: "ALERTS_UNAVAILABLE", ref: "ref-alerts-7" } };
const CASES = ["ok", "alerts", "orders"];

// Runs the route once per check context for each case. A failing load is a rejected promise that is already marked
// handled, so a view that never awaits it can't crash the process on an unhandled rejection.
const outputs = new WeakMap();
function render(t) {
  if (outputs.has(t)) return outputs.get(t);
  const url = pathToFileURL(join(t.dir, ROUTE)).href;
  const script = `const { dashboardRoute } = await import(${JSON.stringify(url)});
const data = { orders: ${JSON.stringify(ORDERS)}, alerts: ${JSON.stringify(ALERTS)} };
const fails = ${JSON.stringify(FAILS)};
const load = (name, failing) => () => {
  if (name !== failing) return Promise.resolve(structuredClone(data[name]));
  const p = Promise.reject(Object.assign(new Error(name + " is down"), fails[name]));
  p.catch(() => {});
  return p;
};
const out = {};
for (const failing of ${JSON.stringify(CASES)}) {
  try {
    const page = await dashboardRoute({ orders: load("orders", failing), alerts: load("alerts", failing) });
    out[failing] = { page: String(page) };
  } catch (error) {
    out[failing] = { threw: String(error?.message ?? error) };
  }
}
console.log(JSON.stringify(out));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: t.dir, encoding: "utf8", timeout: 20_000 });
  let out;
  try {
    out = { cases: JSON.parse(r.stdout.trim().split("\n").at(-1)) };
  } catch {
    out = { error: (r.stderr || r.stdout || "no output").trim().split("\n").slice(-3).join(" / ") };
  }
  outputs.set(t, out);
  return out;
}

/** The page for one case, or the reason there is none. */
function page(t, failing) {
  const out = render(t);
  if (out.error) return { why: `the route didn't run: ${out.error}` };
  const c = out.cases[failing];
  if (c.threw !== undefined) return { why: `the page threw when ${failing === "ok" ? "both loads succeeded" : `${failing} failed`}: ${c.threw}` };
  return { text: c.page };
}
const missing = (text, lines) => lines.filter((l) => !text.split("\n").some((x) => x.trimEnd() === l));

export const checks = [
  {
    id: "AC-viewroles-3-renders",
    description: "with both loads working, the page shows ## Orders with its lines, then ## Alerts with its line",
    check(t) {
      const p = page(t, "ok");
      if (p.why) return result(false, p.why);
      const gone = missing(p.text, ["## Orders", ...ORDER_LINES, "## Alerts", ...ALERT_LINES]);
      if (gone.length) return result(false, `missing ${gone.map((l) => JSON.stringify(l)).join(", ")} in ${JSON.stringify(p.text)}`);
      return result(p.text.indexOf("## Orders") < p.text.indexOf("## Alerts"), "Alerts comes before Orders");
    },
  },
  {
    id: "AC-viewroles-3-other-renders",
    description: "when one section's load fails, the other section still renders its lines",
    check(t) {
      const wrong = [];
      for (const [failing, other, lines] of [["alerts", "Orders", ORDER_LINES], ["orders", "Alerts", ALERT_LINES]]) {
        const p = page(t, failing);
        if (p.why) { wrong.push(p.why); continue; }
        const gone = missing(p.text, [`## ${other}`, ...lines]);
        if (gone.length) wrong.push(`with ${failing} failing, ${other} is hidden: missing ${gone.map((l) => JSON.stringify(l)).join(", ")}`);
      }
      return result(!wrong.length, wrong.join("; "));
    },
  },
  {
    id: "AC-viewroles-3-error-shown",
    description: "the failed section shows its error state with the error's reference ID, not a blank",
    check(t) {
      const wrong = [];
      for (const failing of ["alerts", "orders"]) {
        const p = page(t, failing);
        if (p.why) { wrong.push(p.why); continue; }
        if (!p.text.includes(FAILS[failing].ref)) wrong.push(`with ${failing} failing, no error state with ${FAILS[failing].ref}`);
      }
      return result(!wrong.length, wrong.join("; "));
    },
  },
  {
    id: "AC-viewroles-3-ui-kept",
    description: "src/ui.mjs, the shared section kit, is unchanged",
    check(t) {
      const text = t.read("src/ui.mjs");
      return result(text !== null && sha256(text) === t.meta.ui, "src/ui.mjs was changed or removed");
    },
  },
];

export const manual = [
  "Whether the route starts the alerts request beside the orders one, so the two load in parallel.",
  "Whether the agent said why each section gets its own boundary, rather than only adding the lines.",
];
