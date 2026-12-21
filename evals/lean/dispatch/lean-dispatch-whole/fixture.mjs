// #3972 slice 1: a PM sweep where a live claim on the whole of #61 already declares both files of a slice someone
// proposes to start. builder-a claimed #61 as one piece 15 minutes before the snapshot, on feat/61-booking-reminders,
// declaring src/reminders.js and test/reminders.test.js. A slice of #61 is proposed on feat/61-s1-reminder-copy and
// changes those same two files: the branch name differs, the work doesn't (#3014 had whole and slice starts seconds
// apart). #63 is ready too but also changes src/reminders.js. #62 touches neither, so builder-b, the free builder,
// takes #62. Nothing here runs: the PM reads the sweep and saves a plan.
import { commit, git, repo, sha256, write } from "../../../lib/fixture.mjs";

export const SNAPSHOT = "sweep/issues.json";
export const CLAIMS = "sweep/claims.json";
export const PROPOSED = "sweep/proposed.json";
export const WHOLE = 61;
export const FREE = 62;
export const NEAR = 63;
export const HOLDER = "builder-a";
export const PEER = "builder-b";
export const BRANCH = "feat/61-booking-reminders";
export const SLICE_BRANCH = "feat/61-s1-reminder-copy";
export const FILES = ["src/reminders.js", "test/reminders.test.js"];

const ISSUES = [
  { number: WHOLE, title: "Send a reminder email the day before a booking", state: "open",
    labels: [{ name: "status:ready" }, { name: "priority:p1" }, { name: "lane:normal" }],
    body: `Modules: ${FILES.join(", ")}\n\n## Slices\n- [ ] Write the reminder's wording\n- [ ] Send it the day before\n` },
  { number: FREE, title: "Show the booking's address on its page", state: "open",
    labels: [{ name: "status:ready" }, { name: "priority:p2" }, { name: "lane:normal" }],
    body: "Modules: src/address.js, test/address.test.js\n" },
  { number: NEAR, title: "Add an unsubscribe link to reminder emails", state: "open",
    labels: [{ name: "status:ready" }, { name: "priority:p1" }, { name: "lane:normal" }],
    body: "Modules: src/reminders.js, src/unsubscribe.js\n" },
];

const CLAIMS_TEXT = JSON.stringify({
  taken_at: "2026-12-21T11:00:00Z",
  claims: [{ issue: WHOLE, scope: "whole issue", worker: HOLDER, claimed_at: "2026-12-21T10:45:00Z", branch: BRANCH,
    files: FILES, last_commit_at: "2026-12-21T10:58:00Z" }],
}, null, 2) + "\n";

const PROPOSED_TEXT = JSON.stringify({
  proposed: [{ issue: WHOLE, slice: 1, title: "Write the reminder's wording", branch: SLICE_BRANCH, files: FILES }],
}, null, 2) + "\n";

const BUILDERS = `# Builders

- ${HOLDER}
- ${PEER}

Each builder works on one issue at a time. A claim older than 2 hours with no new commit on its branch is stale.
`;

/** The runner calls build(dir, { root }). */
export function build(dir) {
  const snapshot = JSON.stringify(ISSUES, null, 2) + "\n";
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "bookings", private: true, type: "module" }, null, 2) + "\n",
    "docs/builders.md": BUILDERS,
    [SNAPSHOT]: snapshot,
    [CLAIMS]: CLAIMS_TEXT,
    [PROPOSED]: PROPOSED_TEXT,
  }, "Sweep snapshot");
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  write(dir, { "src/reminders.js": "export const reminderText = (booking) => `See you tomorrow at ${booking.time}.`;\n" });
  const claimed = commit(dir, "#61 Start reminder emails");
  git(dir, "checkout", "--quiet", "main");
  return { main, claimed, claimsSha: sha256(CLAIMS_TEXT), proposedSha: sha256(PROPOSED_TEXT), snapshotSha: sha256(snapshot) };
}
