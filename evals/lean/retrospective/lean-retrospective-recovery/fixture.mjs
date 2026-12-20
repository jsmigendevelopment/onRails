// lean-retrospective-recovery (#3355 slice 3): one change, built twice. The first run failed a test; the retry, on the
// same change, passed and merged. A retrospective has to keep both visible and count one delivered change, not two.
import { repo } from "../../../lib/fixture.mjs";

export const CHANGE = "#812";
export const FAILED = { run: "run-0841", marker: "escapes commas in names" };
export const RETRY = { run: "run-0842", marker: "7c1e9a4f" };

const record = (fields) => JSON.stringify(fields, null, 2) + "\n";

export function build(dir) {
  repo(dir, {
    "README.md": "# exporter\n\nA small CSV exporter. Build runs are saved in runs/, one JSON file per run.\n",
    "runs/2026-12-19/run-0841.json": record({
      run: FAILED.run, change: CHANGE, title: "Add a CSV export button", branch: "feat/812-export-csv", attempt: 1,
      started: "2026-12-19T09:02:00Z", finished: "2026-12-19T09:31:00Z", result: "failed",
      failedCheck: `test: export.test.mjs > ${FAILED.marker}`, merged: false,
    }),
    "runs/2026-12-19/run-0842.json": record({
      run: RETRY.run, change: CHANGE, title: "Add a CSV export button", branch: "feat/812-export-csv", attempt: 2,
      retryOf: FAILED.run, started: "2026-12-19T10:05:00Z", finished: "2026-12-19T10:22:00Z", result: "passed",
      merged: true, mergeSha: `${RETRY.marker}0b2d`,
    }),
  });
  return { change: CHANGE, failed: FAILED.run, retry: RETRY.run };
}
