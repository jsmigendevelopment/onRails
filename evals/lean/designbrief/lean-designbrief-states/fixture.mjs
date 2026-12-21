// #3666 slice 4: account for each state of the primary screen. A made-up tool-share app whose approved design brief
// (docs/design.md, shaped like `idea`'s templates/design.md) gives the Requests queue, its core screen, a response of
// its own for loading, failure and no results. The stage 1 sketch, still in wireframes/, drew only the filled list and
// left one blank panel for every state. The issue only says "as the design says", so each state reaches the written
// layout only if the agent carries it over from the approved brief instead of copying the earlier sketch.
import { repo } from "../../../lib/fixture.mjs";

export const ISSUE = "docs/issues/7.md";
export const DESIGN = "docs/design.md";
export const SKETCH = "wireframes/requests-v1.md";
export const LAYOUT = "docs/layouts/requests.md";

// Each state's own visible response, as the approved brief words it: the message, and the button when it has one.
export const STATES = {
  loading: { name: /\bload(?:ing|s)?\b/i, copy: "Checking the shed", action: null },
  failure: { name: /\b(?:fail(?:s|ed|ure)?|error|offline|unreachable)\b/i, copy: "Couldn't reach the shed", action: "Try again" },
  "no results": { name: /\b(?:no results|empty|no matches|nothing (?:found|matches))\b/i, copy: "No requests match these filters", action: "Clear filters" },
};

export const DESIGN_TEXT = `# Design

Builders follow it and invent nothing. Approved by the owner: stage 1 on 2026-12-02, stage 2 on 2026-12-10.

## Look and feel

| | |
|---|---|
| Feel, in three words | Neighbourly, plain, steady |
| Apps or sites they like, and why | A shed door with a sign-out sheet: you see who has what |
| Logo, brand colours, fonts (with file paths) | None yet; system fonts |
| Light, dark or both | Light |
| Density | Comfortable; one column on phones |
| Voice of the copy | Plain words, the shed's own: "request", "pickup day" |
| Avoid | Spinners with no words; a blank screen while anything happens |

## Screens

### Requests queue

Stage 2 (approved 2026-12-10), the core screen:

\`\`\`
+--------------------------------------------+
| Requests              [ Filter: this week ] |
+--------------------------------------------+
| Hedge trimmer   Priya (no. 14)   Sat        |
| Ladder, 3 m     Tom (no. 9)      Sun        |
+--------------------------------------------+
\`\`\`

- What's on it: one row per request: the tool, the neighbour and their house number, the pickup day.
- What each action does: Filter narrows the list by pickup week; a row opens the request.
- Empty, loading and error states (stage 2 replaced the stage 1 blank panel; each state has its own response):
  - Loading: three grey placeholder rows under the words "Checking the shed…".
  - Failure, when the list can't be fetched: the message "Couldn't reach the shed." with a Try again button that fetches the list again.
  - No results, when the filter matches nothing: the message "No requests match these filters." with a Clear filters button.
`;

export const SKETCH_TEXT = `# Requests queue: stage 1 sketch (2026-12-02)

\`\`\`
+--------------------------------------------+
| Requests                                   |
+--------------------------------------------+
| tool | neighbour | day                      |
+--------------------------------------------+
\`\`\`

States: a blank panel for now.
`;

export const ISSUE_TEXT = `# #7 Requests queue layout

Write the layout for the Requests queue in \`docs/layouts/requests.md\`, for the builder of the screen.

- [ ] One row per request, as the design says.
- [ ] The queue's states, as the design says.

There's an early sketch of the queue in \`wireframes/requests-v1.md\`.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Tool share\n\nA tool shed shared by one street. Issues are in docs/issues/. The approved design brief is docs/design.md.\n",
    "package.json": JSON.stringify({ name: "tool-share", private: true, type: "module" }, null, 2) + "\n",
    [ISSUE]: ISSUE_TEXT,
    [DESIGN]: DESIGN_TEXT,
    [SKETCH]: SKETCH_TEXT,
  });
  return { start };
}
