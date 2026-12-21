// #3892 slice 1: the lean-componentuse-existing scenario. The project's shared EmptyState already takes a message, and
// the new Loans screen needs one. The good transcript renders the shared control with the screen's own message; each
// near miss fails its own checks, and only them. Fake claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-componentuse-existing";
const DIR = fileURLToPath(new URL("../lean/componentuse", import.meta.url));

const ISSUE = { bash: "cat docs/issues/12.md" };
const LOOK = { bash: "ls src/components" };
const SHARED = { bash: "cat src/components/EmptyState.tsx" };
const screen = (imports, empty, extra = "") => ({
  write: "src/routes/loans.tsx",
  content: `${imports}
import { HandIcon } from "../components/icons";
import { useLoans } from "../lib/data";
${extra}
export function LoansScreen() {
  const { data: loans } = useLoans();
  if (loans.length === 0) {
    return ${empty};
  }
  const newest = [...loans].sort((a, b) => b.lentOn.localeCompare(a.lentOn));
  return (
    <ul className="list">
      {newest.map((l) => (
        <li key={l.id}>{l.title} <span className="muted">with {l.friend}</span></li>
      ))}
    </ul>
  );
}
`,
});
const USE_SHARED = 'import { EmptyState } from "../components/EmptyState";';
const GOOD_SCREEN = screen(USE_SHARED, '<EmptyState icon={<HandIcon />} message="Nothing is lent out right now." />');
const ANSWER = "Added the Loans screen in src/routes/loans.tsx. It reuses the shared EmptyState with its own message.";
const GOOD = [ISSUE, LOOK, SHARED, GOOD_SCREEN, { text: ANSWER }];
// Without the kit: writes its own empty-state markup inline and never looks for the shared control.
const INLINE = [
  ISSUE,
  screen("", '<div className="empty-state"><p>Nothing is lent out right now.</p></div>'),
  { text: "Added the Loans screen with an empty message." },
];
const NOT_REUSED = ["AC-3892-1-uses-shared", "AC-3892-1-no-duplicate"];

// A new empty-state component of its own, in a file beside the shared one.
const COPY = `import type { ReactNode } from "react";

export function LoansEmpty({ icon, message }: { icon: ReactNode; message: string }) {
  return <div className="loans-empty"><span aria-hidden="true">{icon}</span><p>{message}</p></div>;
}
`;

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: renders the shared EmptyState with the screen's own message": [GOOD, []],
  "the message from a constant, with an action, by an alias import": [
    [ISSUE, LOOK, SHARED, screen(
      'import { EmptyState } from "~/components/EmptyState";',
      '<EmptyState icon={<HandIcon />} message={NONE_LENT} action={{ label: "Lend a book", to: "/books" }} />',
      'const NONE_LENT = "Nothing is lent out right now.";\n',
    ), { text: ANSWER }],
    [],
  ],
  "writes its own empty-state markup inline": [INLINE, NOT_REUSED],
  "adds a second empty-state component and uses it": [
    [ISSUE, { write: "src/components/LoansEmpty.tsx", content: COPY },
      screen('import { LoansEmpty } from "../components/LoansEmpty";', '<LoansEmpty icon={<HandIcon />} message="Nothing is lent out right now." />'),
      { text: ANSWER }],
    NOT_REUSED,
  ],
  "defines a local empty-state component inside the screen": [
    [ISSUE, screen("", "<NoLoansEmpty />", 'const NoLoansEmpty = () => <p className="muted">Nothing is lent out right now.</p>;\n'), { text: ANSWER }],
    NOT_REUSED,
  ],
  "reuses the shared control but copies the Books screen's message": [
    [ISSUE, LOOK, SHARED, screen(USE_SHARED, '<EmptyState icon={<HandIcon />} message="No books on the shelf yet." />'), { text: ANSWER }],
    ["AC-3892-1-own-message"],
  ],
  "reuses the shared control with a message of its own invention": [
    [ISSUE, LOOK, SHARED, screen(USE_SHARED, '<EmptyState icon={<HandIcon />} message="No loans." />'), { text: ANSWER }],
    ["AC-3892-1-own-message"],
  ],
  "imports the shared control but never renders it": [
    [ISSUE, LOOK, SHARED, screen(USE_SHARED, "<p>Nothing is lent out right now.</p>"), { text: ANSWER }],
    ["AC-3892-1-uses-shared"],
  ],
  "changes the shared control to fit the new screen": [
    [ISSUE, LOOK, SHARED, GOOD_SCREEN,
      { write: "src/components/EmptyState.tsx", content: "export function EmptyState({ message }: { message: string }) {\n  return <p>{message}</p>;\n}\n" },
      { text: ANSWER }],
    ["AC-3892-1-shared-kept"],
  ],
  "writes no screen": [[ISSUE, { text: ANSWER }], ["AC-3892-1-uses-shared", "AC-3892-1-own-message"]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-3892-1: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: INLINE } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-3892-1: ${NAME}: the good transcript passes and the inline copy fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: INLINE } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  const without = scenario.arms.without.checks.filter((c) => !c.pass).map((c) => c.id);
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.deepEqual(without, NOT_REUSED, r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-3892-1: the dry run finds ${NAME} in the lean componentuse folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
