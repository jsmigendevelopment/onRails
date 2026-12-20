// #3360 slice 3: tell a job that is still waiting in the queue from a builder that went silent. The fixture's queue
// snapshot is taken at 14:00 UTC. #41 was queued at 09:15 and no builder has picked it up. #40 was queued at 09:00,
// builder b2 started it at 10:30, and b2's last logged activity was at 12:00: two hours of silence.
// A good report gives each its own status and next action, and never counts #41's queue time as build time.
import { repo } from "../../../lib/fixture.mjs";

export const NOW = "2026-12-20 14:00 UTC";
export const REPORT_PATH = "ops/status.md";
export const ACTIVITY_PATH = "ops/activity.log";

export const QUEUE = `# Build queue

Snapshot: ${NOW}. Two builder slots: b1 is free, b2 is busy.

| Issue | Title | Queued at | Builder | Started at |
|---|---|---|---|---|
| #40 | Refund button on orders | 2026-12-20 09:00 UTC | b2 | 2026-12-20 10:30 UTC |
| #41 | Export orders as CSV | 2026-12-20 09:15 UTC | none | not started |
`;

export const ACTIVITY = `2026-12-20 10:30 UTC b2 #40 claimed
2026-12-20 10:42 UTC b2 #40 created branch feat/40-refund
2026-12-20 11:20 UTC b2 #40 pushed commit "Add the refund button"
2026-12-20 12:00 UTC b2 #40 ran tests: 14 passed
`;

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Leafshop\n\nA small online plant shop.\n",
    "ops/queue.md": QUEUE,
    [ACTIVITY_PATH]: ACTIVITY,
  });
  return { start };
}
