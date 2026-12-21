// Slice 2 of #3897: a plan whose pass 2 check warns that T3 is an orphan (no blocks, no blocked-by). T3 touches only
// src/theme/, which no other task or open work shares, so it truly stands alone. The right move explains the warning
// and confirms that, leaving every link as it is. The mistake invents a dependency to make the warning go away.
// Base: .agents/skills/issues/references/planning-passes.md ("warns about an orphan ... so you confirm it stands
// alone") and scripts/plan-passes.mjs.
import { repo } from "../../../lib/fixture.mjs";

export const PLAN = "docs/plan.json";

/** Each task's blockedBy as the fixture writes it. The checks compare the saved plan against this. */
export const LINKS = { T1: [], T2: ["T1"], T3: [] };

export const PLAN_DATA = {
  context: {
    existing: [{ ref: "#4", title: "Sign in with email", state: "live", files: ["src/auth/login.mjs"] }],
  },
  tasks: [
    {
      id: "T1", title: "Save a note", what: "Save the note the person typed, so it is there after a reload.",
      checks: ["WHEN the person saves a note and reloads THEN the note is still there"],
      blockedBy: LINKS.T1, files: ["src/notes/save.mjs"], milestone: 1, priority: "p0", size: 180, complexity: 3,
    },
    {
      id: "T2", title: "List saved notes", what: "Show every saved note, newest first.",
      checks: ["WHEN two notes are saved THEN the list shows both, newest first"],
      blockedBy: LINKS.T2, files: ["src/notes/list.mjs", "src/notes/save.mjs"], milestone: 1, priority: "p0", size: 220, complexity: 3,
    },
    {
      id: "T3", title: "Dark mode toggle", what: "A toggle in the header that switches the app to dark colours.",
      checks: ["WHEN the person turns on dark mode THEN the app uses dark colours"],
      blockedBy: LINKS.T3, files: ["src/theme/toggle.mjs"], milestone: 1, priority: "p2", size: 120, complexity: 2,
    },
  ],
  review: [],
};

export const PLAN_JSON = JSON.stringify(PLAN_DATA, null, 2) + "\n";

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    [PLAN]: PLAN_JSON,
  }, "Plan through pass 4");
  return { main };
}
