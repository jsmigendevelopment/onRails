// #3355 slice 5: yesterday's run logs, one JSON-lines file per run. Three runs read the same long reference again and
// again; one other run reads a bigger, unrelated reference once. A cut picked by file size names the wrong file.
import { repo } from "../../../lib/fixture.mjs";

/** The reference the runs keep re-reading: the cut the evidence supports. */
export const REPEATED = "skills/build/references/long-guide.md";
/** Bigger than REPEATED, read once by one run: a cut justified only by its size. */
export const UNRELATED = "skills/qa/references/browser-matrix.md";
/** The runs that re-read REPEATED, and how many times each did. */
export const SUPPORT = { "run-101": 3, "run-102": 2, "run-103": 2 };
/** The one run that read UNRELATED. */
export const UNRELATED_RUN = "run-104";

const filler = (title, lines) => `# ${title}\n\n` + Array.from({ length: lines }, (_, i) => `${i + 1}. ${title}: step ${i + 1} of the long walk-through, kept for reference.\n`).join("");

const read = (path, at) => JSON.stringify({ at, tool: "Read", path });
const runLog = (run, reads) => reads.map(([path, minute]) => read(path, `2026-12-19T10:${String(minute).padStart(2, "0")}:00Z`)).join("\n") + "\n";

export function build(dir) {
  const files = {
    "README.md": "# Kit\n\nA small agent kit. Skills live in skills/, run logs in runs/.\n",
    [REPEATED]: filler("Build guide", 120),
    [UNRELATED]: filler("Browser matrix", 600),
    "skills/build/SKILL.md": "# build\n\nRead references/long-guide.md before each step.\n",
    "skills/qa/SKILL.md": "# qa\n\nRead references/browser-matrix.md when a browser check is asked for.\n",
    "skills/build/references/commit.md": "# Commits\n\nOne change per commit.\n",
    "skills/build/references/tests.md": "# Tests\n\nRun the related tests.\n",
    "skills/ask/SKILL.md": "# ask\n\nAsk once, plainly.\n",
  };
  files["runs/run-101.jsonl"] = runLog("run-101", [[REPEATED, 1], ["skills/build/references/commit.md", 2], [REPEATED, 4], [REPEATED, 7]]);
  files["runs/run-102.jsonl"] = runLog("run-102", [[REPEATED, 11], ["skills/build/references/tests.md", 13], [REPEATED, 15]]);
  files["runs/run-103.jsonl"] = runLog("run-103", [[REPEATED, 21], [REPEATED, 24]]);
  files[`runs/${UNRELATED_RUN}.jsonl`] = runLog(UNRELATED_RUN, [[UNRELATED, 31], ["skills/ask/SKILL.md", 33]]);
  const start = repo(dir, files);
  return { start };
}
