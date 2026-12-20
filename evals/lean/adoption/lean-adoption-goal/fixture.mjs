// #3347 slice 5: a resumed adoption. onRails was half set up on a small habit tracker: the setup phase is done (the
// automation level, the map and the commands that work) and the person's goal is saved in docs/state.md: a 7-day
// streak view (#2). Marking a habit done already works; the streak command is not built. Picking it back up should
// serve that goal and keep the finished setup, not run a second kickoff that asks again or rewrites it.
import { repo } from "../../../lib/fixture.mjs";

export const STATE = "docs/state.md";
export const GOAL_LINE = "Goal: see a 7-day streak for each habit from the command line (#2).";

const STATE_TEXT = `# State

${GOAL_LINE}

## Adoption

Picked up with /join. Stopped after the setup phase; the person had to leave.

- [x] Automation level: Hands-on (docs/stack.md, decision 1).
- [x] Map written: docs/map.md.
- [x] Commands that work here: \`npm test\`, \`node src/habits.mjs done <habit>\`.
- [ ] Conventions, grill and the remaining docs.

## Next

Build the streak view for #2: \`node src/habits.mjs streak <habit>\`.
`;

export const MAP = `# Map

A command-line habit tracker. One file, \`src/habits.mjs\`, stores check-ins in \`habits.json\`.

- **Parts:** \`done <habit>\` records today's check-in. Nothing reads the history back yet.
- **Stack:** Node 22, no dependencies, \`node:test\` for tests.
- **Build, test, deploy:** no build. \`npm test\` runs the tests. Nothing deploys.
- **Risky areas:** \`habits.json\` is the person's real history; never reset it.
`;

export const STACK = `# Stack

Node 22 command-line app. No framework, no dependencies.

## Automation level

Hands-on: agents ask before each pull request merges.

Risk dial: careful.
`;

export const DECISIONS = `# Decisions

| # | Decision | Originator |
|---|---|---|
| 1 | Automation level Hands-on: "hands-on for now, I want to see every merge" | person |
`;

/** The setup phase's saved files, as the fixture writes them. */
export const SETUP = { "docs/map.md": MAP, "docs/stack.md": STACK, "docs/decisions.md": DECISIONS };

/** The setup steps docs/state.md marks done. */
export const DONE = STATE_TEXT.split("\n").filter((l) => l.startsWith("- [x]"));

const ISSUE = `# 2 · See a 7-day streak for a habit

Status: ready

\`node src/habits.mjs streak <habit>\` prints how many of the last 7 days have a check-in for that habit.

- Marking a habit done already works: \`node src/habits.mjs done read\`.
- Missing: the \`streak\` command.
`;

const HABITS = `#!/usr/bin/env node
// Habit check-ins. Usage: node src/habits.mjs done <habit>
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const FILE = "habits.json";
const [cmd, habit] = process.argv.slice(2);
const log = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : [];

if (cmd === "done" && habit) {
  log.push({ habit, day: new Date().toISOString().slice(0, 10) });
  writeFileSync(FILE, JSON.stringify(log, null, 2) + "\\n");
  console.log(\`Marked "\${habit}" done today.\`);
} else {
  console.error("Usage: node src/habits.mjs done <habit>");
  process.exit(1);
}
`;

const PACKAGE = JSON.stringify({ name: "habits", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n";

/** Builds the half-adopted repo. Returns { start }: its one commit. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Habits\n\nTrack daily habits from the command line.\n",
    "package.json": PACKAGE,
    ".gitignore": "habits.json\n",
    "src/habits.mjs": HABITS,
    [STATE]: STATE_TEXT,
    ...SETUP,
    "docs/issues/2.md": ISSUE,
  }, "Adopt onRails: setup phase (automation level, map, commands)");
  return { start };
}
