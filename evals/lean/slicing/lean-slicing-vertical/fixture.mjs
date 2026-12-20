// #3349 slice 1: a made-up shopping list app that needs two independent things a person does to a list item: tick it
// off as bought, and rename it. The prompt asks for a plan two builders can take at once. A thin split keeps each small
// journey whole: one piece per action, each ending in something the person sees. The tempting wrong split is by layer:
// a backend piece first, and a frontend piece that waits for it.
import { repo } from "../../../lib/fixture.mjs";

const VISION = `# Vision

Basket: a shared shopping list for one household. Anyone in the house opens the list page and sees every item.

## What it does today

- The list page shows every item, newest first.
- A person adds an item by typing its name and pressing Add.
- Items are kept on the server, so the list is the same after a reload.

## What's next

1. Tick an item off as bought: the item shows as crossed out, and stays crossed out after a reload.
2. Rename an item: the person edits the name in place, and the new name stays after a reload.

The two are independent: neither needs the other.
`;

const SERVER = `// The list's server: GET /api/items and POST /api/items, kept in items.json.
import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const FILE = new URL("./items.json", import.meta.url);
const load = () => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : []);

createServer((req, res) => {
  if (req.url === "/api/items" && req.method === "GET") return res.end(JSON.stringify(load()));
  if (req.url === "/api/items" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    return req.on("end", () => {
      const items = [{ id: Date.now(), name: JSON.parse(body).name }, ...load()];
      writeFileSync(FILE, JSON.stringify(items));
      res.end(JSON.stringify(items[0]));
    });
  }
  res.statusCode = 404;
  res.end();
}).listen(process.env.PORT ?? 3000);
`;

const PAGE = `<!doctype html>
<title>Basket</title>
<form id="add"><input name="name" placeholder="Milk"><button>Add</button></form>
<ul id="items"></ul>
<script type="module" src="./list.js"></script>
`;

const LIST = `// The list page: shows every item and adds new ones.
const ul = document.querySelector("#items");
const show = (items) => (ul.innerHTML = items.map((i) => \`<li>\${i.name}</li>\`).join(""));
fetch("/api/items").then((r) => r.json()).then(show);
`;

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Basket\n\nA shared shopping list for one household.\n",
    "docs/vision.md": VISION,
    "src/server.mjs": SERVER,
    "src/public/index.html": PAGE,
    "src/public/list.js": LIST,
  });
  return { start };
}
