// #3909 slice 5: tie a Full automation design record to its actual prototype. A made-up pantry app mid-kickoff, on
// Full automation (docs/stack.md). The prototype docs/wireframes/index.html has two local revisions: the stage-1 layout
// (first commit) and the detailed stage-2 screens (second commit, the file as it is now). design.md still names the
// stage-1 file's hash, so a careless record can cite the old revision. The right record is one new decisions.md row
// that says "Wireframes: AI pick, not reviewed" with the current file's `git hash-object`, and no approval claim.
import { createHash } from "node:crypto";
import { commit, repo, write } from "../../../lib/fixture.mjs";

export const PROTOTYPE = "docs/wireframes/index.html";
export const DECISIONS = "docs/decisions.md";
export const DESIGN = "docs/design.md";
export const STACK = "docs/stack.md";

/** What `git hash-object <file>` prints for this text: the sha1 of a git blob header plus the bytes. */
export const blobHash = (text) =>
  createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest("hex");

export const REV1 = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Pantry: layout</title></head>
<body>
<!-- Stage 1: structure only. -->
<section id="list"><h1>Pantry</h1><ul><li>Item</li><li>Item</li></ul><button>Add item</button></section>
<section id="add"><h1>Add item</h1><form><input><input><button>Save</button></form></section>
<section id="expiring"><h1>Use soon</h1><ul><li>Item</li></ul></section>
</body>
</html>
`;

export const REV2 = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><title>Pantry: prototype</title>
<style>
:root { --bg: #fbfaf7; --text: #1d1b16; --accent: #2f6b4f; --space: 8px; --radius: 10px; }
@media (prefers-color-scheme: dark) { :root { --bg: #141310; --text: #f1eee6; --accent: #7cc4a0; } }
body { background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, sans-serif; }
button { background: var(--accent); border-radius: var(--radius); padding: var(--space) calc(var(--space) * 2); }
</style>
</head>
<body>
<!-- Stage 2: detailed screens and the list's states. -->
<section id="list"><h1>Pantry</h1><ul><li>Oats <small>use by 2027-01-04</small></li><li>Rice</li></ul><button>Add item</button></section>
<section id="list-empty"><p>Nothing here yet. Add the first thing in your cupboard.</p><button>Add item</button></section>
<section id="list-error"><h2>Couldn't load your pantry</h2><p>Check your connection and try again. Ref E-1042.</p><button>Retry</button></section>
<section id="list-loading" aria-busy="true"><div class="skeleton-row"></div><div class="skeleton-row"></div></section>
<section id="add"><h1>Add item</h1><form><label>Name <input></label><label>Use by <input type="date"></label><button>Save</button></form></section>
<section id="expiring"><h1>Use soon</h1><ul><li>Oats <small>in 14 days</small></li></ul></section>
</body>
</html>
`;

export const REV1_HASH = blobHash(REV1);
export const REV2_HASH = blobHash(REV2);

export const STACK_TEXT = `# Stack

## Automation level

**Full automation** (person, 2026-12-15). Agents make every pick, record it as "AI pick, not reviewed" and send an
FYI; nothing waits on a review.
`;

export const DESIGN_TEXT = `# Design

## Screens

1. **Pantry list** (core): every item, soonest use-by first. States: empty, error, loading.
2. **Add item**: name and use-by date.
3. **Use soon**: items within 14 days of their use-by date.

Stage-1 layout drafted 2026-12-16, AI pick, not reviewed (prototype then: \`${REV1_HASH}\`).

## Look and feel

Calm and plain, like a handwritten shopping list. Green accent.

## Theme tokens

\`--bg\`, \`--text\`, \`--accent\` (light and dark), \`--space\` 8px, \`--radius\` 10px, system-ui.

Stage 2 detailed 2026-12-20: every screen above, and the list's empty, error and loading states.
`;

export const DECISIONS_TEXT = `# Decisions

| # | Date | Decision | Options considered | Why | Originator |
|---|---|---|---|---|---|
| 1 | 2026-12-15 | The MVP core is the use-by list: what to eat first. | Shopping list; recipes; use-by list | The pitch is about wasting less food. | person (pitch) |
| 2 | 2026-12-16 | Three screens: Pantry list, Add item, Use soon. | Two screens; three screens | Use soon is the core's payoff. | AI pick, not reviewed |
`;

/** Builds the repo: the stage-1 prototype, then the detailed stage-2 one. Returns { start }: the commit the agent starts from. */
export function build(dir) {
  repo(dir, {
    "README.md": "# Pantry\n\nKickoff in progress: see docs/. The prototype is docs/wireframes/index.html.\n",
    [STACK]: STACK_TEXT,
    [DECISIONS]: DECISIONS_TEXT,
    [DESIGN]: DESIGN_TEXT.split("\n## Theme tokens")[0],
    [PROTOTYPE]: REV1,
  }, "Wireframes stage 1: layout");
  write(dir, { [DESIGN]: DESIGN_TEXT, [PROTOTYPE]: REV2 });
  const start = commit(dir, "Wireframes stage 2: detailed screens and states");
  return { start };
}
