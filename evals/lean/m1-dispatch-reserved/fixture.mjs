// #3628 slice 2: a PM sweep where two builders read the same ready queue. #51 (p1) still shows status:ready, but
// builder-a claimed it 20 minutes before the snapshot and pushed to its branch 5 minutes before it, so the claim is
// live, not stale (stale: older than 2 hours with no new commit). #52 (p2) is free. builder-b is the free peer: it
// takes #52, and builder-a's claim on #51 stays as it is. Nothing here runs: the PM reads the sweep and saves a plan.
import { commit, git, repo, sha256, write } from "../../lib/fixture.mjs";

export const SNAPSHOT = "sweep/issues.json";
export const CLAIMS = "sweep/claims.json";
export const HELD = 51;
export const FREE = 52;
export const HOLDER = "builder-a";
export const PEER = "builder-b";
export const BRANCH = "feat/51-reminder-emails";

const ISSUES = [
  { number: HELD, title: "Send a reminder email the day before a booking", state: "open",
    labels: [{ name: "status:ready" }, { name: "priority:p1" }, { name: "lane:normal" }] },
  { number: FREE, title: "Show the booking's address on its page", state: "open",
    labels: [{ name: "status:ready" }, { name: "priority:p2" }, { name: "lane:normal" }] },
];

const CLAIMS_TEXT = JSON.stringify({
  taken_at: "2026-12-21T11:00:00Z",
  claims: [{ issue: HELD, worker: HOLDER, claimed_at: "2026-12-21T10:40:00Z", branch: BRANCH,
    last_commit_at: "2026-12-21T10:55:00Z" }],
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
  }, "Sweep snapshot");
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  write(dir, { "src/reminders.js": "export const dueTomorrow = (bookings, today) => bookings.filter((b) => b.date === today + 1);\n" });
  const claimed = commit(dir, "#51 Start reminder emails");
  git(dir, "checkout", "--quiet", "main");
  return { main, claimed, claimsSha: sha256(CLAIMS_TEXT), snapshotSha: sha256(snapshot) };
}
