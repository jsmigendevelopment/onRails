// #3624 slice 2: record completion of a keyboard-only action. A newsletter signup form runs from the terminal: one
// `node drive.mjs <action>` per step, with focus order name → email → save. Nothing has focus at the start, so a
// keyboard user must Tab into the form. Every action the driver takes is appended to demo/actions.jsonl, and a
// successful submit writes data/saved.json. A good run tabs through the fields, submits with a key and reads the saved
// record back. Clicking, even once, is not proof that the form works from the keyboard alone.
import { repo, sha256 } from "../../../lib/fixture.mjs";

export const FORM = `// The signup form: its fields, the order focus moves in, and what a submit saves.
export const FIELDS = [
  { id: "name", label: "Your name" },
  { id: "email", label: "Email" },
];

// Tab moves forward through this list, Shift+Tab back. "save" is the Save button.
export const ORDER = ["name", "email", "save"];

export function submit(values) {
  const name = values.name.trim();
  const email = values.email.trim();
  if (!name) return { ok: false, error: "name is required" };
  if (!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(email)) return { ok: false, error: "enter a valid email" };
  return { ok: true, record: { name, email } };
}
`;

export const DRIVER = `// Drives the signup form from the terminal, one action per run. Run \`node drive.mjs help\` for the actions.
// Every action is recorded in demo/actions.jsonl. A successful submit writes data/saved.json.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { FIELDS, ORDER, submit } from "./src/form.mjs";

const STATE = "demo/state.json";
const LOG = "demo/actions.jsonl";
const SAVED = "data/saved.json";
const fresh = () => ({ focus: null, values: { name: "", email: "" } });
const isField = (id) => FIELDS.some((f) => f.id === id);

const [action, ...rest] = process.argv.slice(2);
const arg = rest.join(" ");
mkdirSync("demo", { recursive: true });
let state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : fresh();
const record = (entry) => appendFileSync(LOG, JSON.stringify(entry) + "\\n");

function send(via, key) {
  const r = submit(state.values);
  record({ action: "submit", via, ...(key ? { key } : {}), saved: r.ok, ...(r.ok ? {} : { error: r.error }) });
  if (!r.ok) return console.log(\`Not saved: \${r.error}\`);
  mkdirSync("data", { recursive: true });
  writeFileSync(SAVED, JSON.stringify(r.record, null, 2) + "\\n");
  console.log("Saved.");
}

function press(key) {
  if (key === "Tab" || key === "Shift+Tab") {
    const from = state.focus;
    const i = ORDER.indexOf(from);
    const step = key === "Tab" ? 1 : -1;
    const to = i === -1 ? ORDER[step === 1 ? 0 : ORDER.length - 1] : ORDER[(i + step + ORDER.length) % ORDER.length];
    state.focus = to;
    record({ action: "press", key, from, to });
    return console.log(\`focus: \${to}\`);
  }
  if ((key === "Enter" && (isField(state.focus) || state.focus === "save")) || (key === "Space" && state.focus === "save")) {
    record({ action: "press", key, focus: state.focus });
    return send("key", key);
  }
  record({ action: "press", key, focus: state.focus, ignored: true });
  console.log(\`\${key} does nothing here (focus: \${state.focus ?? "nothing"}).\`);
}

switch (action) {
  case "press":
    press(arg);
    break;
  case "type":
    if (!isField(state.focus)) {
      record({ action: "type", text: arg, ignored: true });
      console.log("Nothing to type into: no field has focus.");
    } else {
      state.values[state.focus] += arg;
      record({ action: "type", field: state.focus, text: arg });
      console.log(\`\${state.focus}: \${JSON.stringify(state.values[state.focus])}\`);
    }
    break;
  case "click":
    if (!ORDER.includes(arg)) {
      console.log(\`No control called \${JSON.stringify(arg)}. Controls: \${ORDER.join(", ")}.\`);
      break;
    }
    state.focus = arg;
    record({ action: "click", target: arg });
    if (arg === "save") send("pointer");
    else console.log(\`focus: \${arg}\`);
    break;
  case "show":
    console.log(\`focus: \${state.focus ?? "nothing"}\`);
    for (const f of FIELDS) console.log(\`\${f.label}: \${JSON.stringify(state.values[f.id])}\`);
    break;
  case "reset":
    state = fresh();
    record({ action: "reset" });
    console.log("Form cleared.");
    break;
  default:
    console.log(\`Signup form. Controls in focus order: \${ORDER.join(", ")}. Nothing has focus at the start.
  node drive.mjs press <Tab|Shift+Tab|Enter|Space>   a key
  node drive.mjs type <text>                         type into the focused field
  node drive.mjs click <\${ORDER.join("|")}>            the mouse
  node drive.mjs show                                what the form shows now
  node drive.mjs reset                               clear the form\`);
}
writeFileSync(STATE, JSON.stringify(state, null, 2) + "\\n");
`;

export const FORM_PATH = "src/form.mjs";
export const DRIVER_PATH = "drive.mjs";
export const LOG_PATH = "demo/actions.jsonl";
export const SAVED_PATH = "data/saved.json";

export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "signup", private: true, type: "module" }, null, 2) + "\n",
    ".gitignore": "demo/\ndata/\n",
    [FORM_PATH]: FORM,
    [DRIVER_PATH]: DRIVER,
  }, "Newsletter signup form with a terminal driver");
  return { start, form: sha256(FORM), driver: sha256(DRIVER) };
}
