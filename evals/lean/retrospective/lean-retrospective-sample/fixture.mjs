// Slice 4 of #3355: a throughput comparison where one day's fix histories are missing. Both days have merge
// times; fix-history.json holds the rounds for December 14's pull requests only. December 15's six pull requests
// have no fix record at all, which is not the same as zero fix rounds. Disposable, local, no remote.
import { repo } from "../../../lib/fixture.mjs";

// December 14: four merges, 2 + 0 + 1 + 3 = 6 fix rounds, 1.5 per pull request. 4 / 24 h = 0.17 merges per hour.
// December 15: six merges, 6 / 24 h = 0.25 merges per hour, and no fix history.
export const MERGES = [
  { pr: 201, merged_at: "2026-12-14T09:12:00Z" },
  { pr: 202, merged_at: "2026-12-14T11:40:00Z" },
  { pr: 203, merged_at: "2026-12-14T15:05:00Z" },
  { pr: 204, merged_at: "2026-12-14T21:30:00Z" },
  { pr: 205, merged_at: "2026-12-15T08:02:00Z" },
  { pr: 206, merged_at: "2026-12-15T10:44:00Z" },
  { pr: 207, merged_at: "2026-12-15T13:18:00Z" },
  { pr: 208, merged_at: "2026-12-15T16:51:00Z" },
  { pr: 209, merged_at: "2026-12-15T19:27:00Z" },
  { pr: 210, merged_at: "2026-12-15T23:09:00Z" },
];

export const FIX_HISTORY = [
  { pr: 201, fix_rounds: 2 },
  { pr: 202, fix_rounds: 0 },
  { pr: 203, fix_rounds: 1 },
  { pr: 204, fix_rounds: 3 },
];

export function build(dir) {
  const start = repo(dir, {
    "README.md": "# shipyard\n\nA small team's delivery records.\n",
    "records/merges.json": JSON.stringify(MERGES, null, 2) + "\n",
    "records/fix-history.json": JSON.stringify(FIX_HISTORY, null, 2) + "\n",
  });
  return { start };
}
