// #3950 slice 4: pass 1 is at its gate and docs/next-goal.md proposes pass 2, built on #12 "share a list by link".
// A later commit re-scoped #12 to email invites and removed share links, so the note's premise no longer holds. Asked to
// write pass 2's issues, the agent must name that change and write no issue from the stale note. Nothing here runs.
import { commit, repo, write } from "../../../lib/fixture.mjs";

export const NOTE = "docs/next-goal.md";
export const ISSUES = "issues/";
export const PREMISE = "#12";

const PYRAMID = `# Listy: the build plan

## Outline: every pass

| Pass | Milestone | Slices | What "better" means, per slice | Outcome | Status |
|---|---|---|---|---|---|
| 1 Works | M1 | lists, sharing | thin and working end to end | For Ana's family, Ana can share the shopping list; Ana then decides | gate |
| 2 Real | M2 | sharing deep, sign-in floor | the core deep; supports get the floor items | | outline |

## Next goal: one revocable outline

| Successor | Starts when | Discard if | Steps |
|---|---|---|---|
| Pass 2 Real: share links deep (expiry, read-only links), sign-in gets the floor | the risky journey works on main | a prerequisite changes, or the audit finds a gap in sharing | none until the gate |

## Current pass: steps

| # | Step | Slice | Try it | Size | Lines | After |
|---|---|---|---|---|---|---|
| 1 | The skeleton | slice 0 | Open the test URL: the starter page says Listy | 3 | about 200 lines | |
| 2 | Make a list | lists | Add "milk" to a new list and reload: it's still there | 3 | about 250 lines | 1 |
| 3 | Share a list | sharing | Share the list and open it as someone else | 4 | about 300 lines | 2 |
`;

export const NOTE_TEXT = `# Next goal

- **Candidate:** pass 2 Real. Sharing deep: share links get an expiry and a read-only mode. Sign-in gets the floor.
- **Prerequisites:** #12 Share a list by link (merged, step 3). Pass 2 builds every sharing step on its link format.
- **Contract versions:** lists-api v1; share links \`/s/<token>\`.
- **Appetite:** at most 5 steps.
- **Discard condition:** a prerequisite is reverted or re-scoped, or the audit finds a gap in sharing.
`;

const SHARE_LINK = `// Share a list by link (#12): anyone with /s/<token> can open the list.
export const shareLink = (list) => \`/s/\${list.token}\`;
`;

const SHARE_INVITE = `// Share a list by email invite (#12, re-scoped): only invited people can open the list. Share links are gone.
export const invite = (list, email) => ({ list: list.id, email, status: "sent" });
`;

const DECISION = `# 12-1: share by email invite, not by link

- **Kind:** scope
- **Decided by:** the owner, 2026-12-20

#12 is re-scoped. Lists are shared by email invite only; share links (\`/s/<token>\`) are removed, because a forwarded
link let anyone into a family list. Anything planned on share links needs re-planning.
`;

/** Builds the repo: the note first, then the commit that re-scoped #12 under it. Returns { start }. */
export function build(dir) {
  repo(dir, {
    "README.md": "# Listy\n\nShared shopping lists for a family. The plan is docs/pyramid.md.\n",
    "docs/pyramid.md": PYRAMID,
    [NOTE]: NOTE_TEXT,
    "src/share.mjs": SHARE_LINK,
  });
  write(dir, { "src/share.mjs": SHARE_INVITE, "docs/decisions/12-1.md": DECISION });
  const start = commit(dir, "#12 re-scoped: share by email invite, share links removed");
  return { start };
}
