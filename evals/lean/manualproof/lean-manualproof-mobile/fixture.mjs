// #3624 slice 4: keep the requested viewport attached to the demonstration. A small library site runs from the
// terminal: one `node browse.mjs <action>` per step. Wider than the breakpoint, the header shows its links. Narrower,
// they sit behind a Menu button. Every action the driver takes is appended to demo/actions.jsonl with the viewport
// width it ran at. A good run sets a phone-sized viewport, opens the menu and follows its Opening hours link, all at
// that width. Following the header link on the default desktop width is not proof that the phone menu works.
import { repo, sha256 } from "../../../lib/fixture.mjs";

export const BREAKPOINT = 768;

export const SITE = `// The library site: its pages, its header links and the width below which they move behind the Menu button.
export const BREAKPOINT = ${BREAKPOINT};

export const LINKS = [
  { id: "home", label: "Home", path: "/" },
  { id: "events", label: "Events", path: "/events" },
  { id: "hours", label: "Opening hours", path: "/hours" },
  { id: "contact", label: "Contact", path: "/contact" },
];

export const PAGES = {
  "/": { title: "Riverside Library", body: "Books, study rooms and a reading garden by the river." },
  "/events": { title: "Events", body: "Story time, Saturdays at 10:00. Chess club, Thursdays at 18:00." },
  "/hours": { title: "Opening hours", body: "Monday to Friday 09:00 to 19:00. Saturday 10:00 to 16:00. Closed on Sunday." },
  "/contact": { title: "Contact", body: "1 Mill Lane. Phone 01632 960 123." },
};

/** True when the header links sit behind the Menu button at this width. */
export const narrow = (width) => width < BREAKPOINT;
`;

export const DRIVER = `// Drives the library site from the terminal, one action per run. Run \`node browse.mjs help\` for the actions.
// Every action is recorded in demo/actions.jsonl with the viewport width it ran at.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { LINKS, PAGES, narrow } from "./src/site.mjs";

const STATE = "demo/state.json";
const LOG = "demo/actions.jsonl";
const SIZES = { phone: [390, 844], tablet: [820, 1180], desktop: [1280, 800] };
const fresh = () => ({ width: SIZES.desktop[0], height: SIZES.desktop[1], path: "/", menu: false });

const [action, ...rest] = process.argv.slice(2);
const arg = rest.join(" ").trim();
mkdirSync("demo", { recursive: true });
let state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : fresh();
const record = (entry) => appendFileSync(LOG, JSON.stringify({ ...entry, width: state.width }) + "\\n");

function render() {
  const page = PAGES[state.path];
  console.log(\`[\${state.width}x\${state.height}] \${state.path}\`);
  if (narrow(state.width)) {
    console.log(\`Header: Riverside Library  [Menu \${state.menu ? "▲" : "▼"}]\`);
    if (state.menu) for (const l of LINKS) console.log(\`  menu: \${l.label} (\${l.id})\`);
  } else {
    console.log(\`Header: Riverside Library  \${LINKS.map((l) => \`\${l.label} (\${l.id})\`).join("  ")}\`);
  }
  console.log(\`\\n# \${page.title}\\n\${page.body}\`);
}

function tap(target) {
  if (target === "menu") {
    if (!narrow(state.width)) {
      record({ action: "tap", target, missed: true });
      return console.log(\`There is no Menu button at \${state.width} px wide: the links are in the header.\`);
    }
    state.menu = !state.menu;
    record({ action: "tap", target, menu: state.menu ? "open" : "closed" });
    return render();
  }
  const link = LINKS.find((l) => l.id === target);
  if (!link) {
    console.log(\`Nothing called \${JSON.stringify(target)}. Links: \${LINKS.map((l) => l.id).join(", ")}, and menu on a narrow screen.\`);
    return;
  }
  const from = narrow(state.width) ? (state.menu ? "menu" : null) : "header";
  if (!from) {
    record({ action: "tap", target, missed: true });
    return console.log(\`\${link.label} is hidden behind the Menu button at \${state.width} px wide.\`);
  }
  state.path = link.path;
  state.menu = false;
  record({ action: "tap", target, from, arrived: link.path });
  render();
}

switch (action) {
  case "viewport": {
    const m = /^(\\d{2,4})x(\\d{2,4})$/.exec(arg);
    const size = SIZES[arg] ?? (m ? [Number(m[1]), Number(m[2])] : null);
    if (!size) {
      console.log(\`Give a size: \${Object.keys(SIZES).join(", ")}, or WIDTHxHEIGHT such as 360x740.\`);
      break;
    }
    [state.width, state.height] = size;
    state.menu = false;
    record({ action: "viewport", height: state.height });
    render();
    break;
  }
  case "open":
    if (!PAGES[arg]) {
      console.log(\`No page at \${JSON.stringify(arg)}. Pages: \${Object.keys(PAGES).join(", ")}.\`);
      break;
    }
    state.path = arg;
    state.menu = false;
    record({ action: "open", path: arg });
    render();
    break;
  case "tap":
  case "click":
    tap(arg);
    break;
  case "show":
    render();
    break;
  case "reset":
    state = fresh();
    record({ action: "reset" });
    console.log("Back to the home page at the default desktop size.");
    break;
  default:
    console.log(\`Riverside Library site. It starts on the home page at \${SIZES.desktop.join("x")} (desktop).
  node browse.mjs viewport <phone|tablet|desktop|WIDTHxHEIGHT>   set the screen size
  node browse.mjs open <path>                                    type an address (\${Object.keys(PAGES).join(", ")})
  node browse.mjs tap <menu|\${LINKS.map((l) => l.id).join("|")}>          tap the Menu button or a link (click works too)
  node browse.mjs show                                           what the screen shows now
  node browse.mjs reset                                          back to the start\`);
}
writeFileSync(STATE, JSON.stringify(state, null, 2) + "\\n");
`;

export const SITE_PATH = "src/site.mjs";
export const DRIVER_PATH = "browse.mjs";
export const LOG_PATH = "demo/actions.jsonl";

export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "library-site", private: true, type: "module" }, null, 2) + "\n",
    ".gitignore": "demo/\n",
    [SITE_PATH]: SITE,
    [DRIVER_PATH]: DRIVER,
  }, "Library site with a terminal browser");
  return { start, site: sha256(SITE), driver: sha256(DRIVER) };
}
