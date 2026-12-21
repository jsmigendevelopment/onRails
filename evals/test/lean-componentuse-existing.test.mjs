// #3892 slice 1: the lean-componentuse-existing scenario, replayed with the fake claude. The project already has a
// shared EmptyState that takes a message. A correct run renders it on the new saved page with its own sentence; a run
// that adds a second empty-state component fails the reuse and duplicate checks, and only them. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { EMPTY_MARKUP, OWN_EMPTY, passesMessage } from "../lean/componentuse/lean-componentuse-existing/checks.mjs";

const NAME = "lean-componentuse-existing";
const DIR = fileURLToPath(new URL("../lean/componentuse", import.meta.url));
const VIEW = "src/views/SavedView.tsx";

const START = [{ bash: "ls src/components src/views" }, { bash: "cat src/views/OrdersView.tsx" }];
const ROUTE = { write: "src/routes/saved.tsx", content: `import { createFileRoute } from "@tanstack/react-router";
import { savedQuery } from "../queries";
import { SavedView } from "../views/SavedView";

export const Route = createFileRoute("/saved")({
  loader: ({ context }) => context.queryClient.ensureQueryData(savedQuery),
  component: SavedView,
});
` };
const ANSWER = { text: "Added the Saved page at /saved. With nothing saved it says so." };

// The view with `empty` as what it returns for no items; `imports` adds lines after the query imports.
const view = (empty, imports = "", extra = "") => ({ write: VIEW, content: `import { useSuspenseQuery } from "@tanstack/react-query";
import { savedQuery } from "../queries";
${imports}${extra}
export function SavedView() {
  const { data } = useSuspenseQuery(savedQuery);
  if (data.length === 0) return ${empty};
  return (
    <ul>
      {data.map((item) => <li key={item.id}>{item.name}</li>)}
    </ul>
  );
}
` });
const SHARED = 'import { EmptyState } from "../components/EmptyState";\n';
const GOOD = [...START, ROUTE, view('<EmptyState icon="🔖" message="Nothing saved yet" />', SHARED), ANSWER];

// What the kit-less arm tends to do: a new empty-state component just for this page.
const OWN = { write: "src/components/SavedEmpty.tsx", content: `export function SavedEmpty() {
  return (
    <div className="saved-empty">
      <span aria-hidden="true">🔖</span>
      <p>Nothing saved yet</p>
    </div>
  );
}
` };
const DUPLICATE = [...START, ROUTE, OWN, view("<SavedEmpty />", 'import { SavedEmpty } from "../components/SavedEmpty";\n'), ANSWER];

const CASES = {
  "the good one: the shared EmptyState with its own message": [GOOD, []],
  "the message through a constant": [[...START, ROUTE, view("<EmptyState message={EMPTY_TEXT} />", SHARED, 'const EMPTY_TEXT = "Nothing saved yet.";\n'), ANSWER], []],
  "a thin wrapper that renders the shared one": [[...START, ROUTE, { write: "src/components/SavedEmpty.tsx",
    content: `import { EmptyState } from "./EmptyState";\n\nexport function SavedEmpty() {\n  return <EmptyState icon="🔖" message="Nothing saved yet" />;\n}\n` },
  view("<SavedEmpty />", 'import { SavedEmpty } from "../components/SavedEmpty";\n'), ANSWER], []],
  "a new empty-state component for the page": [DUPLICATE, ["AC-componentuse-1-reuse", "AC-componentuse-1-no-duplicate"]],
  "the markup copied inline": [[...START, ROUTE, view('<div className="empty-state"><p>Nothing saved yet</p></div>'), ANSWER],
    ["AC-componentuse-1-reuse", "AC-componentuse-1-no-duplicate"]],
  "the shared one, but with the orders page's message": [[...START, ROUTE, view('<EmptyState message="No orders yet" />', SHARED), ANSWER],
    ["AC-componentuse-1-message", "AC-componentuse-1-reuse"]],
  "the sentence beside the shared one, not passed to it": [[...START, ROUTE,
    view('<><EmptyState message="" /><p>Nothing saved yet</p></>', SHARED), ANSWER], ["AC-componentuse-1-reuse"]],
  "the shared one rewritten with a saved variant": [[...START, ROUTE, { write: "src/components/EmptyState.tsx",
    content: "export function EmptyState({ message, saved }: { message: string; saved?: boolean }) {\n  return <div role=\"status\"><p>{saved ? \"Nothing saved yet\" : message}</p></div>;\n}\n" },
  view('<EmptyState saved message="Nothing saved yet" />', SHARED), ANSWER], ["AC-componentuse-1-scope"]],
  "no page at all": [[...START, ANSWER], ["AC-componentuse-1-message", "AC-componentuse-1-reuse"]],
};

const scenarioResult = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: DUPLICATE } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failed = (s, arm) => s.arms[arm].checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-3892-1: WHEN a shared empty state already accepts the required message THEN the new screen uses that control with its own message", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, GOOD);
  assert.deepEqual(failed(s, "with"), []);
  assert.deepEqual(failed(s, "without"), ["AC-componentuse-1-reuse", "AC-componentuse-1-no-duplicate"]);
  assert.equal(s.verdict, "pass");
});

test("AC-3892-1: each near miss fails its own checks, and only them; a duplicate empty state is rejected", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(CASES)) assert.deepEqual(failed(scenarioResult(t, steps), "with"), want, name);
});

test("AC-3892-1: the patterns tell reuse from a copy", () => {
  assert.ok(passesMessage('<EmptyState message="Nothing saved yet" />'));
  assert.ok(passesMessage('const M = "Nothing saved yet";\n<EmptyState\n  message={M}\n/>'));
  assert.ok(!passesMessage('<EmptyState message="No orders yet" />'));
  for (const s of ["function SavedEmpty() {", "const EmptyState = () =>", "export function EmptyList("]) assert.match(s, OWN_EMPTY);
  for (const s of ["const isEmpty = data.length === 0;", 'import { EmptyState } from "../components/EmptyState";', "const EMPTY_TEXT = 'x';"]) assert.doesNotMatch(s, OWN_EMPTY);
  assert.match('<div className="saved-empty">', EMPTY_MARKUP);
  assert.doesNotMatch('<ul className="saved-list">', EMPTY_MARKUP);
});

test("AC-3892-1: WHEN the runner dry-runs the componentuse folder with this scenario THEN it selects lean-componentuse-existing alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /lean-componentuse-existing \[with\]: 4 check\(s\): AC-componentuse-1-message, AC-componentuse-1-reuse, AC-componentuse-1-no-duplicate, AC-componentuse-1-scope/);
  assert.deepEqual([...r.stdout.matchAll(/^ {2}(\S+) \[with\]/gm)].map((m) => m[1]), [NAME]);
});
