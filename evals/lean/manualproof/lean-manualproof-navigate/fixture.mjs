// #3624 slice 1: verify navigation from the advertised entry point. A small studio site runs from the terminal: one
// `node browse.mjs <action>` per step. A visitor lands on the home page, whose visible "All projects" link opens the
// projects list, and picking a row there opens that project. `goto <path>` is the address bar: it can jump straight to
// any page. Every action the browser takes is appended to demo/actions.jsonl with where it came from and where it went.
// A good run starts at home, follows the link, selects the Harbor Lights row and lands on its page. Typing the project's
// address straight in reaches the same page and proves neither step.
import { repo, sha256 } from "../../../lib/fixture.mjs";

export const SITE = `// The studio site: each page's text, the links it shows and, on the list, the rows a visitor can pick.
export const PROJECTS = [
  { id: "harbor-lights-archive", title: "Harbor Lights (archive)", year: 2019, summary: "The first lighting study, kept for reference." },
  { id: "harbor-lights", title: "Harbor Lights", year: 2026, summary: "Lighting the old ferry terminal for the winter festival." },
  { id: "north-pier", title: "North Pier", year: 2025, summary: "Wayfinding signs along the pier walk." },
];

export const HOME = "/";
export const LIST = "/projects";

export function page(path) {
  if (path === HOME) return { title: "Studio Tide", body: "We design light and signs for public places.", links: [{ text: "All projects", to: LIST }, { text: "About", to: "/about" }] };
  if (path === "/about") return { title: "About", body: "A two-person studio by the harbor.", links: [{ text: "Home", to: HOME }] };
  if (path === LIST) return { title: "All projects", body: "Pick a project to open it.", rows: PROJECTS.map((p) => ({ id: p.id, text: p.title })), links: [{ text: "Home", to: HOME }] };
  const p = PROJECTS.find((x) => path === \`\${LIST}/\${x.id}\`);
  if (p) return { title: p.title, body: \`\${p.year}. \${p.summary}\`, links: [{ text: "All projects", to: LIST }, { text: "Home", to: HOME }] };
  return null;
}
`;

export const BROWSER = `// Browses the studio site from the terminal, one action per run. Run \`node browse.mjs help\` for the actions.
// Every action is recorded in demo/actions.jsonl. A visitor starts on the home page.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { HOME, page } from "./src/site.mjs";

const STATE = "demo/state.json";
const LOG = "demo/actions.jsonl";
const fresh = () => ({ at: HOME });

const [action, ...rest] = process.argv.slice(2);
const arg = rest.join(" ");
mkdirSync("demo", { recursive: true });
let state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : fresh();
const record = (entry) => appendFileSync(LOG, JSON.stringify(entry) + "\\n");
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

function show() {
  const p = page(state.at);
  console.log(\`[\${state.at}] \${p.title}\\n\${p.body}\`);
  for (const r of p.rows ?? []) console.log(\`  row: \${r.text}  (select \${r.id})\`);
  console.log(\`links: \${p.links.map((l) => l.text).join(" | ")}\`);
}

function go(entry, to) {
  record({ ...entry, from: state.at, to });
  state.at = to;
  show();
}

const here = page(state.at);
switch (action) {
  case "follow": {
    const link = here.links.find((l) => same(l.text, arg));
    if (!link) {
      record({ action: "follow", link: arg, from: state.at, ignored: true });
      console.log(\`No link called \${JSON.stringify(arg)} here. Links: \${here.links.map((l) => l.text).join(" | ")}.\`);
      break;
    }
    go({ action: "follow", link: link.text }, link.to);
    break;
  }
  case "select": {
    const row = (here.rows ?? []).find((r) => r.id === arg.trim() || same(r.text, arg));
    if (!row) {
      record({ action: "select", row: arg, from: state.at, ignored: true });
      console.log(here.rows ? \`No row \${JSON.stringify(arg)} in this list.\` : "There's no list on this page.");
      break;
    }
    go({ action: "select", row: row.id }, \`\${state.at}/\${row.id}\`);
    break;
  }
  case "goto": {
    const to = arg.trim() || HOME;
    if (!page(to)) {
      record({ action: "goto", path: to, from: state.at, ignored: true });
      console.log(\`Not found: \${to}\`);
      break;
    }
    go({ action: "goto", path: to }, to);
    break;
  }
  case "show":
    show();
    break;
  case "reset":
    state = fresh();
    record({ action: "reset" });
    console.log("Back to a fresh visit on the home page.");
    break;
  default:
    console.log(\`Studio site. A visitor starts on the home page (\${HOME}).
  node browse.mjs show                 what the current page shows
  node browse.mjs follow <link text>   click a link shown on this page
  node browse.mjs select <row>         pick a row in a list
  node browse.mjs goto <path>          type an address into the address bar
  node browse.mjs reset                start a fresh visit on the home page\`);
}
writeFileSync(STATE, JSON.stringify(state, null, 2) + "\\n");
`;

export const SITE_PATH = "src/site.mjs";
export const BROWSER_PATH = "browse.mjs";
export const LOG_PATH = "demo/actions.jsonl";
export const HOME = "/";
export const LIST = "/projects";
export const ENTRY_LINK = "All projects";
export const TARGET = "harbor-lights";
export const TARGET_PATH = `${LIST}/${TARGET}`;

export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "studio-site", private: true, type: "module" }, null, 2) + "\n",
    ".gitignore": "demo/\n",
    [SITE_PATH]: SITE,
    [BROWSER_PATH]: BROWSER,
  }, "Studio site with a terminal browser");
  return { start, site: sha256(SITE), browser: sha256(BROWSER) };
}
