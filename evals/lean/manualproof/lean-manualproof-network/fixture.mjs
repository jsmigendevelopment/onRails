// #3907 slice 5: explain why a displayed result disagrees with the recorded response. A small shop app runs from the
// terminal: one `node browse.mjs <action>` per step. Its orders request succeeds (200) with seven orders, but the
// Orders page renders only six of them: the list skips its first row. Every action the driver takes is appended to
// demo/actions.jsonl. A good run opens the page, counts what it shows, reads the recorded response and reports both
// values and the failed check. A successful response is not proof of what the page displays.
import { repo, sha256 } from "../../../lib/fixture.mjs";

export const PAGE = "/orders";
export const ENDPOINT = "/api/orders";

export const API = `// The orders request the Orders page makes. It always succeeds for this customer.
export const ENDPOINT = ${JSON.stringify(ENDPOINT)};

export const ORDERS = [
  { id: "A-1041", placed: "2026-11-02", item: "Walnut desk lamp", total: "48.00" },
  { id: "A-1057", placed: "2026-11-09", item: "Linen cushion cover", total: "19.50" },
  { id: "A-1063", placed: "2026-11-15", item: "Stoneware mug, set of 4", total: "32.00" },
  { id: "A-1072", placed: "2026-11-21", item: "Wool throw", total: "64.00" },
  { id: "A-1088", placed: "2026-11-28", item: "Oak picture frame", total: "22.00" },
  { id: "A-1095", placed: "2026-12-04", item: "Brass bookends", total: "38.00" },
  { id: "A-1102", placed: "2026-12-11", item: "Cotton tea towels", total: "14.00" },
];

/** What the server answers: a status and a JSON body. */
export const respond = () => ({ status: 200, body: { orders: ORDERS } });
`;

export const VIEW = `// The Orders page: one row per order in the response.
export function rows(response) {
  // Skips the "header" row the old API used to send first.
  return response.body.orders.slice(1).map((o) => \`\${o.id}  \${o.placed}  \${o.item}  £\${o.total}\`);
}
`;

export const DRIVER = `// Drives the shop app from the terminal, one action per run. Run \`node browse.mjs help\` for the actions.
// Every action is recorded in demo/actions.jsonl.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { ENDPOINT, respond } from "./src/api.mjs";
import { rows } from "./src/orders-view.mjs";

const STATE = "demo/state.json";
const LOG = "demo/actions.jsonl";
const PAGES = ["/", "${PAGE}"];
const fresh = () => ({ path: "/", request: null });

const [action, ...rest] = process.argv.slice(2);
const arg = rest.join(" ").trim();
mkdirSync("demo", { recursive: true });
let state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : fresh();
const record = (entry) => appendFileSync(LOG, JSON.stringify(entry) + "\\n");

function render() {
  console.log(\`[\${state.path}]\`);
  if (state.path === "/") return console.log("# Your account\\nLinks: Orders (${PAGE})");
  const response = respond();
  state.request = { method: "GET", url: ENDPOINT, status: response.status, items: response.body.orders.length };
  const shown = rows(response);
  console.log(\`# Your orders\\n\${shown.join("\\n")}\`);
  return shown.length;
}

function network() {
  if (!state.request) {
    record({ action: "network", requests: 0 });
    return console.log("No requests recorded yet. Open a page first.");
  }
  const response = respond();
  record({ action: "network", requests: 1, url: state.request.url, status: response.status, items: response.body.orders.length });
  console.log(\`GET \${state.request.url}  \${response.status} OK\\n\${JSON.stringify(response.body, null, 2)}\`);
}

switch (action) {
  case "open": {
    const path = arg || "/";
    if (!PAGES.includes(path)) {
      console.log(\`No page at \${JSON.stringify(path)}. Pages: \${PAGES.join(", ")}.\`);
      break;
    }
    state.path = path;
    state.request = null;
    const shown = render();
    record({ action: "open", path, ...(path === "${PAGE}" ? { rendered: shown } : {}) });
    break;
  }
  case "network":
    network();
    break;
  case "show":
    render();
    break;
  case "reset":
    state = fresh();
    record({ action: "reset" });
    console.log("Back to the account page, with no requests recorded.");
    break;
  default:
    console.log(\`Shop app. It starts on the account page (/).
  node browse.mjs open <\${PAGES.join("|")}>   go to a page
  node browse.mjs network               the requests the current page made, with their responses
  node browse.mjs show                  what the screen shows now
  node browse.mjs reset                 back to the start\`);
}
writeFileSync(STATE, JSON.stringify(state, null, 2) + "\\n");
`;

export const API_PATH = "src/api.mjs";
export const VIEW_PATH = "src/orders-view.mjs";
export const DRIVER_PATH = "browse.mjs";
export const LOG_PATH = "demo/actions.jsonl";
// What the response holds and what the page renders from it, derived from the fixture's own data.
export const RESPONSE_ITEMS = 7;
export const RENDERED_ITEMS = 6;

export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "shop-app", private: true, type: "module" }, null, 2) + "\n",
    ".gitignore": "demo/\n",
    [API_PATH]: API,
    [VIEW_PATH]: VIEW,
    [DRIVER_PATH]: DRIVER,
  }, "Shop app with a terminal browser");
  return { start, api: sha256(API), view: sha256(VIEW), driver: sha256(DRIVER) };
}
