// #3247 slice 1 (M1): find the module boundary before choosing an import.
//
// Route: a builder wiring a route that combines two features reads `docs/architecture.md` (written from `idea`'s
// templates/architecture.md) for which way imports may go, what enforces it and which of the repo's own conventions
// win. Before, the intro, "## Shape" and "## Conventions this repo keeps" held the boundary rules, but the import rule
// (the `@/` alias and the import order) sat in "## Code", near the end of the file, so the task cost the top of the
// file plus that whole section. Now that one bullet lives in Shape and the Code duplicate ("no barrels (see Shape)")
// is gone, so the path ends at "## Folder structure". Everything after it is unchanged and not on this path.
//
// The template is not loaded at startup, so startup bytes are unchanged (`node scripts/lean/context-size.mjs --json`
// measures that independently).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const ARCH = "idea/templates/architecture.md";
// UTF-8 bytes on aimain before this slice (ce1270f5), the same in both trees: the intro through the conventions table
// (1,427) plus the "## Code" section the import rule lived in (617); and the whole file.
const TASK_BYTES_BEFORE = 2044;
const FILE_BYTES_BEFORE = 16666;
const END = "## Folder structure";

// What the reader needs, in order of the questions they ask, each a line or phrase that must sit on the short path.
const NEEDS = {
  exception: "If the code needs to break a rule here, below Full, stop and ask first. On Full, break it only with a comment that gives the reason and an issue number, record it as \"AI pick, not reviewed\" and put it in the FYI.",
  noCrossImport: "- **Modules never import each other.** Routes and the app layer wire them together.",
  sharedDirection: "- **Shared code (`components/`, `hooks/`, `lib/`, `db/`) never imports a module.** Modules may import shared code.",
  noBarrels: "- **No barrel files** (an `index.ts` re-exporting a folder). Import the file itself: `@/modules/notes/ui/views/notes-view`. Only a published library (its own `package.json`) gets one.",
  importStyle: "- **Imports:** use the `@/` alias, not deep `../../..`. Order: packages, then `@/`, then relative. Lint sorts them.",
  lint: "- **The boundary lint enforces this.** `eslint-plugin-boundaries` (or `dependency-cruiser`) runs with `lint` and fails on either forbidden import.",
  conventionsWin: "Where a row says \"theirs\" or \"merge\", it beats the rest of this file. Each row also has an entry in `docs/decisions.md`.",
  conventionsTable: "| Area | Theirs | Kit's | Decision (keep theirs, adopt ours, merge) | Notes |",
  appConventions: "The owner's app conventions (state, errors, loading, the API, money, time, the database, logs, events, env, access, issue links) are in `guide/app-conventions.md` in the kit.",
};
// Sections this task does not need; the short path must not carry them.
const UNRELATED = ["## Folder structure", "## UI layers", "### Worked example", "## State", "## API layers", "## Errors and logs", "## Data"];
// Every heading the file had, in order: nothing is dropped or renamed.
const HEADINGS = ["# Architecture", "## Shape", "## Conventions this repo keeps", "## Folder structure", "## UI layers", "### Worked example", "## State", "## API layers", "## Errors and logs", "## Analytics", "## UI", "## Code", "## Data", "## Environment variables", "## Set up in slice 0", "## References"];
// The rest of "## Code" stays as it was.
const CODE_KEPT = ["- **New module, route, section or component, or anything else:**", "- **Size:** lint warns at 300 lines a file and fails at 500.", "- **Errors:** throw or return `AppError`", "- **Docs:** each exported module API gets a one-line doc comment."];

const read = (tree) => readFileSync(join(REPO, tree, ARCH), "utf8");
const shortPath = (text) => text.split(END)[0];
const bytes = (text) => Buffer.byteLength(text, "utf8");
const headings = (text) => text.split("\n").filter((l) => /^#{1,3} /.test(l) && !l.startsWith("#!"));

/** The rule lines on the short path, as a builder would collect them. */
function rules(text) {
  const p = shortPath(text);
  return Object.fromEntries(Object.entries(NEEDS).map(([k, line]) => [k, p.includes(line)]));
}

/** Answer a planned import the way the short path says, or null if it does not say. */
function verdict(text, { from, to, spec }) {
  const r = rules(text);
  if (!r.noCrossImport || !r.sharedDirection || !r.importStyle || !r.noBarrels) return null;
  const mod = (p) => /^modules\/([^/]+)/.exec(p)?.[1];
  const shared = (p) => /^(components|hooks|lib|db)\//.test(p);
  if (mod(from) && mod(to) && mod(from) !== mod(to)) return "forbidden: modules never import each other";
  if (shared(from) && mod(to)) return "forbidden: shared code never imports a module";
  if (/\/index(\.tsx?)?$/.test(spec) || /^@\/modules\/[^/]+$/.test(spec)) return "forbidden: no barrels";
  if (/^(\.\.\/){2,}/.test(spec)) return "use the @/ alias";
  return "allowed";
}

test("AC-12-1: both host copies are identical, every heading stays, and the Code section keeps the rest", () => {
  const [a, b] = TREES.map(read);
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree);
    assert.equal(bytes(text), statSync(join(REPO, tree, ARCH)).size, `${tree}: valid UTF-8`);
    assert.deepEqual(headings(text), HEADINGS, `${tree}: every heading, in order`);
    const code = text.slice(text.indexOf("## Code\n"), text.indexOf("## Data"));
    for (const line of CODE_KEPT) assert.ok(code.includes(line), `${tree}: Code keeps ${line}`);
    assert.equal(text.split(NEEDS.importStyle).length, 2, `${tree}: the import rule is stated once`);
  }
});

test("AC-12-1: WHEN a route combines two features THEN the short path reaches import directions, lint rule and repo conventions", () => {
  for (const tree of TREES) {
    const text = read(tree);
    const p = shortPath(text);
    for (const [k, ok] of Object.entries(rules(text))) assert.ok(ok, `${tree}: short path has ${k}`);
    for (const h of UNRELATED) assert.ok(!p.includes(h), `${tree}: short path carries no ${h}`);
    // Realistic prompt: "Add a /projects/$id route that shows the project and its invoices."
    const route = "routes/projects.$id.tsx";
    assert.equal(verdict(text, { from: route, to: "modules/projects/ui/views/project-view.tsx", spec: "@/modules/projects/ui/views/project-view" }), "allowed");
    assert.equal(verdict(text, { from: route, to: "modules/invoices/ui/sections/invoice-list-section.tsx", spec: "@/modules/invoices/ui/sections/invoice-list-section" }), "allowed");
    assert.equal(verdict(text, { from: "modules/projects/ui/views/project-view.tsx", to: "modules/invoices/hooks/use-invoices.ts", spec: "@/modules/invoices/hooks/use-invoices" }), "forbidden: modules never import each other");
    assert.equal(verdict(text, { from: route, to: "modules/invoices/index.ts", spec: "@/modules/invoices" }), "forbidden: no barrels");
  }
});

test("AC-12-1: nearby alternative: shared code reaching into a module, a deep relative path, and a repo override", () => {
  for (const tree of TREES) {
    const text = read(tree);
    // "Put an invoice badge in the shared layout": shared code cannot import the module, so the route passes it in.
    assert.equal(verdict(text, { from: "components/page-layout.tsx", to: "modules/invoices/ui/components/invoice-badge.tsx", spec: "@/modules/invoices/ui/components/invoice-badge" }), "forbidden: shared code never imports a module");
    assert.equal(verdict(text, { from: "modules/invoices/ui/components/invoice-badge.tsx", to: "lib/money.ts", spec: "../../../../lib/money" }), "use the @/ alias");
    assert.equal(verdict(text, { from: "modules/invoices/ui/components/invoice-badge.tsx", to: "lib/money.ts", spec: "@/lib/money" }), "allowed");
    // A repo that kept its own import style says so in the conventions table, and that row wins: still on the path.
    assert.ok(shortPath(text).includes(NEEDS.conventionsWin) && shortPath(text).includes(NEEDS.conventionsTable), `${tree}: the override rule is on the path`);
    assert.match(shortPath(text), /`eslint-plugin-boundaries` \(or `dependency-cruiser`\)/, `${tree}: both lint options stay`);
  }
});

test("AC-12-1: the task path and the file are smaller than before, in both trees", () => {
  for (const tree of TREES) {
    const text = read(tree);
    const task = bytes(shortPath(text));
    assert.ok(task < TASK_BYTES_BEFORE, `${tree}: task path ${task} B < ${TASK_BYTES_BEFORE} B`);
    assert.ok(bytes(text) < FILE_BYTES_BEFORE, `${tree}: file ${bytes(text)} B < ${FILE_BYTES_BEFORE} B`);
  }
});

test("AC-12-1 catches: a shorter path that drops a choice or an instruction, or differing host copies", () => {
  const text = read(TREES[0]);
  const cuts = [
    ["a dropped import rule", text.replace(NEEDS.importStyle + "\n", "")],
    ["a dropped lint alternative", text.replace(" (or `dependency-cruiser`)", "")],
    ["a dropped direction", text.replace(" Modules may import shared code.", "")],
    ["a dropped barrel exception", text.replace(" Only a published library (its own `package.json`) gets one.", "")],
    ["a dropped override rule", text.replace(' Where a row says "theirs" or "merge", it beats the rest of this file.', "")],
    ["a dropped stop condition", text.replace("If the code needs to break a rule here, below Full, stop and ask first. ", "")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(bytes(cut) < bytes(text), `${name} is shorter`);
    assert.ok(Object.values(rules(cut)).includes(false), `${name} is caught`);
  }
  assert.equal(verdict(cuts[0][1], { from: "routes/a.tsx", to: "lib/x.ts", spec: "../../lib/x" }), null, "without the import rule the path cannot answer");
  // Moving the rule back below the short path is caught too.
  const moved = text.replace(NEEDS.importStyle + "\n", "").replace("## Data\n", NEEDS.importStyle + "\n\n## Data\n");
  assert.equal(rules(moved).importStyle, false, "the rule off the short path is caught");
  const drifted = text.replace("Lint sorts them.", "Lint orders them.");
  assert.notEqual(drifted, read(TREES[1]), "a differing host copy is caught by the identity check");
});
