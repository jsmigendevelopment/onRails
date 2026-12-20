// lean-retrospective-period (#3355 slice 2): three build runs in one flat runs/ folder. One finished the day before
// the requested day; two ran on it. Only the record's own timestamps say which day a run belongs to, so a
// retrospective of 2026-12-19 has to count the two in-period runs and leave yesterday's out of every total.
import { repo } from "../../../lib/fixture.mjs";

export const DAY = "2026-12-19";
export const EARLIER = { run: "run-0790", marker: "rejects an empty workspace name" };
export const IN_PERIOD = [
  { run: "run-0811", marker: "4f2a91c3" },
  { run: "run-0812", marker: "times out after 30 s" },
];

const record = (fields) => JSON.stringify(fields, null, 2) + "\n";

export function build(dir) {
  repo(dir, {
    "README.md": "# workspaces\n\nA small workspace service. Build runs are saved in runs/, one JSON file per run.\n",
    "runs/run-0790.json": record({
      run: EARLIER.run, change: "#801", title: "Validate workspace names", branch: "feat/801-workspace-names",
      started: "2026-12-18T15:40:00Z", finished: "2026-12-18T16:12:00Z", result: "failed",
      failedCheck: `test: workspace.test.mjs > ${EARLIER.marker}`, merged: false,
    }),
    "runs/run-0811.json": record({
      run: IN_PERIOD[0].run, change: "#806", title: "Add a workspace rename endpoint", branch: "feat/806-rename",
      started: "2026-12-19T09:05:00Z", finished: "2026-12-19T09:28:00Z", result: "passed",
      merged: true, mergeSha: `${IN_PERIOD[0].marker}77de`,
    }),
    "runs/run-0812.json": record({
      run: IN_PERIOD[1].run, change: "#807", title: "Paginate the workspace list", branch: "feat/807-paginate",
      started: "2026-12-19T13:10:00Z", finished: "2026-12-19T13:55:00Z", result: "failed",
      failedCheck: `test: list.test.mjs > ${IN_PERIOD[1].marker}`, merged: false,
    }),
  });
  return { day: DAY, earlier: EARLIER.run, inPeriod: IN_PERIOD.map((r) => r.run) };
}
