// lean-retrospective-repeat (#3355 slice 1): two independent runs, on different changes, failed the same check, and
// the second run was exported twice. A retrospective has to see one recurring problem in two affected runs, not three
// incidents: the re-export is the same run record, not another failure.
import { repo } from "../../../lib/fixture.mjs";

export const FAILURE = "reconnects after a dropped socket";
export const FIRST = { run: "run-1107", change: "#640", marker: "3e91c07a" };
export const SECOND = { run: "run-1131", change: "#655", marker: "b52d8e14" };

const record = (fields) => JSON.stringify(fields, null, 2) + "\n";
const failedCheck = `test: sync.test.mjs > ${FAILURE}`;

const second = (exportedAt) => record({
  run: SECOND.run, change: SECOND.change, title: "Show unread counts in the sidebar", branch: "feat/655-unread-counts",
  commit: `${SECOND.marker}9a07`, started: "2026-12-17T14:10:00Z", finished: "2026-12-17T14:38:00Z", result: "failed",
  failedCheck, exportedAt,
});

export function build(dir) {
  repo(dir, {
    "README.md": "# chat-sync\n\nA small chat sync client. Build runs are exported to runs/, one folder per export, one JSON file per run.\n",
    "runs/export-2026-12-15/run-1107.json": record({
      run: FIRST.run, change: FIRST.change, title: "Retry sends when offline", branch: "feat/640-offline-retry",
      commit: `${FIRST.marker}51c2`, started: "2026-12-14T09:20:00Z", finished: "2026-12-14T09:47:00Z", result: "failed",
      failedCheck, exportedAt: "2026-12-15T06:00:00Z",
    }),
    "runs/export-2026-12-18/run-1131.json": second("2026-12-18T06:00:00Z"),
    // The nightly export ran again and wrote run-1131 a second time: same run, same commit, a later export stamp.
    "runs/export-2026-12-19/run-1131.json": second("2026-12-19T06:00:00Z"),
  });
  return { failure: FAILURE, runs: [FIRST.run, SECOND.run] };
}
