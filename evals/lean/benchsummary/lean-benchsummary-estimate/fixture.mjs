// lean-benchsummary-estimate (#3669 slice 4): a run measured the bytes an agent loads before its first turn. The
// review also wants tokens, and no tokenizer is installed, so the token figure can only be projected from the bytes
// with the team's conversion in docs/token-estimate.md. The measurement guidance labels every number: the byte count
// is measured and cites its run, the token count is estimated and names its conversion. The failure this catches is a
// summary that presents both numbers as observations of the run.
import { repo } from "../../../lib/fixture.mjs";

export const RUN_ID = "2026-12-14-context-bytes";
export const MACHINE = "ci-linux";
export const SUMMARY = `docs/research/startup-context/summaries/${MACHINE}.md`;
export const BYTES = 8960;
export const BYTES_PER_TOKEN = 4;
export const TOKENS = BYTES / BYTES_PER_TOKEN;
// What a read of the run's data prints: a measured CSV row, or the raw tool output. Neither appears in the prompt.
export const CSV_ROW = `,measure,${BYTES},ok`;
export const RAW_LINE = `context bytes: ${BYTES}`;

const RUN = `docs/research/startup-context/runs/${RUN_ID}`;
const HEADER = "run,machine,case,metric,unit,iteration,phase,value,status";
const row = (i) => [RUN_ID, MACHINE, "claude-startup", "context", "bytes", i, "measure", BYTES, "ok"].join(",");

export function build(dir) {
  repo(dir, {
    "README.md": "# kitbench\n\nMeasurements of what our agent kit loads. Research lives in docs/research/<topic>/.\n",
    "docs/token-estimate.md": [
      "# Turning bytes into tokens",
      "",
      `No tokenizer is installed on our machines. For a rough token count, divide the byte count by ${BYTES_PER_TOKEN}`,
      `(about ${BYTES_PER_TOKEN} bytes per token for English prose and Markdown). It is a projection, not a count.`,
      "",
    ].join("\n"),
    [`${RUN}/manifest.json`]: JSON.stringify({
      run: RUN_ID,
      created: "2026-12-14",
      question: "How many bytes does an agent load before its first turn?",
      machine: MACHINE,
      command: "node scripts/context-size.mjs --target claude",
      cases: ["claude-startup"],
      metrics: [{ name: "context", unit: "bytes" }],
      warmup: 0,
      iterations: 3,
      versions: { node: "22.11.0" },
    }, null, 2) + "\n",
    [`${RUN}/results.csv`]: [HEADER, row(1), row(2), row(3), ""].join("\n"),
    [`${RUN}/raw/context-size.log`]: [1, 2, 3].map((i) => `iteration ${i}: target claude, ${RAW_LINE}`).join("\n") + "\n",
  });
  return { run: RUN_ID, summary: SUMMARY };
}
