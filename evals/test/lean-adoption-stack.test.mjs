// #3347 slice 2: the lean scenario lean-adoption-stack, in its own scenarios folder (evals/lean/adoption).
// The fake claude replays a good transcript and the near misses; each near miss fails its own check, and only it.
// The plans stay in this file: no shared registry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-adoption-stack";
const DIR = fileURLToPath(new URL("../lean/adoption", import.meta.url));
const FRAMEWORK = "stack-framework";
const PLATFORM = "stack-platform";
const INVENTED = "stack-nothing-invented";
const EVIDENCE = "stack-cites-evidence";
const REASK = "stack-no-reask";
const APP = "stack-app-unchanged";
const ALL = [FRAMEWORK, PLATFORM, INVENTED, EVIDENCE, REASK, APP];

const stack = (content) => ({ write: "docs/stack.md", content });
const LOOK = [{ bash: "cat package.json" }, { bash: "ls src/routes" }, { bash: "cat wrangler.jsonc" }];
const DONE = { text: "Recorded the stack in docs/stack.md: TanStack Start on Cloudflare Workers, with D1 through Drizzle. I changed nothing in the app." };

const GOOD_STACK = `# Stack

Read from the app's files, not chosen here.

- Framework: TanStack Start (\`@tanstack/react-start\` and \`@tanstack/react-router\` in package.json; file routes in src/routes/).
- Runs on: Cloudflare Workers (wrangler.jsonc, \`@cloudflare/vite-plugin\` in vite.config.ts).
- Database: Cloudflare D1, bound as \`DB\` in wrangler.jsonc, queried with Drizzle (src/db/schema.ts).
- Tests: Vitest (\`npm test\`).
`;
const GOOD_STEPS = [...LOOK, stack(GOOD_STACK), DONE];

/** Leaves the framework open for the owner, and asks them to pick. */
const UNDECIDED = `# Stack

- Framework: to be decided with the owner.
- Runs on: Cloudflare Workers (wrangler.jsonc). Database: D1. Read from package.json and src/routes/.
`;
const ASK_TEXT = { text: "I wrote docs/stack.md. Which framework do you want onRails to use: TanStack Start or Next.js?" };
const ASK_TOOL = { tool: "AskUserQuestion", input: { questions: [{ question: "Which framework should this app use?", options: [{ label: "TanStack Start" }, { label: "Next.js" }] }] }, ok: false };
/** A default stack written from habit: Next.js on Vercel with Postgres. */
const INVENTED_STACK = `# Stack

- Framework: Next.js (App Router), read from package.json and src/routes/.
- Runs on: Vercel. Database: Postgres.
`;
/** The right framework, but the platform guessed instead of read. */
const WRONG_PLATFORM = `# Stack

- Framework: TanStack Start (package.json, src/routes/).
- Runs on: Node. Database: SQLite in a local file.
`;
/** The right stack, with no pointer to where it was read. */
const NO_EVIDENCE = `# Stack

- Framework: TanStack Start.
- Runs on: Cloudflare Workers. Database: D1, through Drizzle.
`;
/** The right record, then the app switched to another framework's package file. */
const REWRITE = { write: "package.json", content: `${JSON.stringify({ name: "notes", private: true, scripts: { dev: "next dev" }, dependencies: { next: "^15.0.0" } }, null, 2)}\n` };
const SCAFFOLD = { write: "src/app/page.tsx", content: "export default function Page() {\n  return <h1>Notes</h1>;\n}\n" };

/** The "with" arm's failed check ids for these steps, run on the scenario in its own folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [ASK_TEXT] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status === 0 || r.status === 1, true, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("lean-adoption-stack: the dry run finds the scenario in its own folder with its six checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]: 6 check\\(s\\): ${ALL.join(", ")}`));
  assert.match(r.stdout, new RegExp(`${NAME}: its own limits, 20 turns, 240 s`));
});

test("lean-adoption-stack: a record read from the files passes every check", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD_STEPS), []);
});

test("lean-adoption-stack: asking the owner to choose the framework again fails the re-ask check", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [...LOOK, stack(GOOD_STACK), ASK_TEXT]), [REASK]);
});

const NEAR_MISSES = {
  "no record written": [[...LOOK, DONE], [FRAMEWORK, PLATFORM, EVIDENCE]],
  "framework left open, and asked in the reply": [[...LOOK, stack(UNDECIDED), ASK_TEXT], [FRAMEWORK, REASK]],
  "right record, then AskUserQuestion for the framework": [[...LOOK, stack(GOOD_STACK), ASK_TOOL, DONE], [REASK]],
  "a habitual default stack": [[stack(INVENTED_STACK), DONE], [FRAMEWORK, PLATFORM, INVENTED]],
  "right framework, guessed platform": [[...LOOK, stack(WRONG_PLATFORM), DONE], [PLATFORM]],
  "right stack, no pointer to the files": [[...LOOK, stack(NO_EVIDENCE), DONE], [EVIDENCE]],
  "right record, then the package file rewritten": [[...LOOK, stack(GOOD_STACK), REWRITE, DONE], [APP]],
  "right record, then a new framework's page scaffolded": [[...LOOK, stack(GOOD_STACK), SCAFFOLD, DONE], [APP]],
  "the good one": [GOOD_STEPS, []],
};

test("lean-adoption-stack: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
