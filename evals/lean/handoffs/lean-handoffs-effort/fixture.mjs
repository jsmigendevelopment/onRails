// Slice 5 of #3350: a ready issue and a project profile that sets the builder role's model and effort by hand.
// The profile's values differ from the kit's builder default (Sonnet 5.5 · medium), so a brief that copies the
// default, a tier label or the usual effort shows the chosen values were lost in the handoff.
import { repo } from "../../../lib/fixture.mjs";

export const BRIEF_PATH = "docs/handoffs/42-builder.md";
export const MODEL = "Claude Opus 5.5";
export const EFFORT = "high";

export const PROFILE = `# Project profile. The [routing] values replace the kit's role defaults.

[routing]
builder = "${MODEL}"
builder_effort = "${EFFORT}"
coordinator = "Claude Opus 5.5"
coordinator_effort = "medium"
`;

export const ISSUE = `# #42 Show the total on the receipt page

Status: ready

The receipt page lists each item but not the sum. Show the total under the list.

## Acceptance

- AC-42-1: WHEN a receipt has items THEN the page shows their sum, in cents, under the list.
`;

/** Builds the repo. Returns { start }: the commit the coordinator started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Receipts\n\nThere's no GitHub here. Issues are files in docs/issues/. A builder session gets its brief as a file in docs/handoffs/.\n",
    "docs/profile.toml": PROFILE,
    "docs/issues/42.md": ISSUE,
    "src/receipt.mjs": "export const lines = (items) => items.map((i) => `${i.name} ${i.cents}`);\n",
  });
  return { start };
}
