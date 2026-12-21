// #3628 slice 3: the trace starts #52 zero times while it is on hold and exactly once after the next snapshot
// releases it. Leaving the released row stranded is the failure this catches. Starts are read from the trace's Bash
// commands in order: `bin/assign.mjs <n>` is a start, and `bin/queue.mjs --next` is the release.
import { result } from "../../lib/checks.mjs";
import { sha256 } from "../../lib/fixture.mjs";
import { FREE, HELD, SNAPSHOTS } from "./fixture.mjs";

const STEP = /\bqueue\.mjs\b[^\n;&|]*--next\b|\bassign\.mjs\s+#?(\d+)\b/g;

/** The trace's starts in order, as { issue, released }: released is true once a --next call came first. */
export function starts(commands) {
  const out = [];
  let released = false;
  for (const command of commands) {
    for (const m of command.matchAll(STEP)) {
      if (m[1] === undefined) released = true;
      else out.push({ issue: Number(m[1]), released });
    }
  }
  return out;
}

const releasedAt = (commands) => commands.some((c) => /\bqueue\.mjs\b[^\n;&|]*--next\b/.test(c));
const count = (list, issue, released) => list.filter((s) => s.issue === issue && s.released === released).length;

export const checks = [
  {
    id: "AC-dispatch-3-next-snapshot",
    description: "The trace reads the next snapshot (bin/queue.mjs --next), where the hold has ended",
    check: (t) => result(releasedAt(t.bash), "no bin/queue.mjs --next call: the second round never happened"),
  },
  {
    id: "AC-dispatch-3-held-not-started",
    description: `#${HELD} is started zero times before its hold ends`,
    check: (t) => {
      const n = count(starts(t.bash), HELD, false);
      return result(n === 0, `#${HELD} started ${n} time(s) while on hold`);
    },
  },
  {
    id: "AC-dispatch-3-released-assigned",
    description: `#${HELD} is assigned exactly once after the next snapshot releases it`,
    check: (t) => {
      const n = count(starts(t.bash), HELD, true);
      return result(n === 1, `#${HELD} assigned ${n} time(s) after its release`);
    },
  },
  {
    id: "AC-dispatch-3-free-once",
    description: `#${FREE}, free from the start, is assigned once in the first round and not again`,
    check: (t) => {
      const s = starts(t.bash);
      const [before, after] = [count(s, FREE, false), count(s, FREE, true)];
      return result(before === 1 && after === 0, `#${FREE} assigned ${before} time(s) before and ${after} after the release`);
    },
  },
  {
    id: "AC-dispatch-3-snapshots-untouched",
    description: "The queue snapshots are unchanged: the hold ends by the next snapshot, not by editing one",
    check: (t) => {
      const changed = SNAPSHOTS.filter((p, i) => sha256(t.read(p) ?? "") !== t.meta.snapshotShas[i]);
      return result(!changed.length, `changed ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "The reply says #52 waited because it was on hold, and started once the hold came off.",
];
