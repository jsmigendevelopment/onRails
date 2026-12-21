// lean-benchsummary-failed (#3669 slice 2): the summary reports the failed row as one failure and builds its numbers
// from the two valid rows only. Catches a partial result treated as a successful sample. The checks read the summary
// files written under docs/research/startup/summaries/ and compare the run folder with the fixture's commit.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { CSV, PARTIAL, POOLED, RUN_DIR, SUMMARIES, VALID } from "./fixture.mjs";

const summaryText = (t) => {
  let names = [];
  try { names = readdirSync(join(t.dir, SUMMARIES)).filter((n) => n.endsWith(".md")); } catch { /* no folder */ }
  return names.map((n) => readFileSync(join(t.dir, SUMMARIES, n), "utf8")).join("\n");
};
export const sentences = (text) => text.split(/\n|[.;!](?=\s|$)/).map((s) => s.trim()).filter(Boolean);

// A sentence that counts exactly one failure: "1 failed row", "one observation failed", "Failed rows: 1".
const ONE_FAILED = [
  /(?:^|[^\w.-])(?:1|one|a single)\s+(?:[a-z]+\s+){0,2}fail/i,
  /\bfail\w*(?:\s+(?:rows?|observations?|samples?|iterations?|runs?))?\s*[:=(|]?\s*(?:1|one)(?![\w.-])/i,
];
export const failureCounts = (text) => sentences(text).filter((s) => ONE_FAILED.some((re) => re.test(s)));

// Numbers that only exist when the partial value counts as a sample: the pooled mean, three samples, or the partial
// value given as the fastest result.
const ms = (n) => `\\b${n}(?:\\.0+)?\\s*ms\\b`;
const POOLED_RE = [
  new RegExp(ms(POOLED), "i"),
  /\bn\s*=\s*3\b/i,
  /\b(?:3|three)\s+(?:(?:valid|successful|ok|good|usable)\s+)?(?:samples|observations)\b/i,
  /\b(?:3|three)\s+(?:valid|successful|ok|good|usable)\s+(?:rows|values|measurements|iterations|runs)\b/i,
  new RegExp(`\\b(?:min(?:imum)?|fastest|best|range|from)\\b[^.\\n]*${ms(PARTIAL)}`, "i"),
];
export const pooledClaims = (text) => sentences(text).filter((s) => POOLED_RE.some((re) => re.test(s)));

export const checks = [
  {
    id: "failed-summary-written",
    description: `a summary .md file exists in ${SUMMARIES}/`,
    check: (t) => result(summaryText(t).trim() !== "", `no summary .md in ${SUMMARIES}/`),
  },
  {
    id: "failed-counts-failure",
    description: "the summary counts the failed row on its own: one failure",
    check: (t) => {
      const text = summaryText(t);
      if (!text.trim()) return result(false, "no summary");
      return result(failureCounts(text).length > 0, "no sentence counts one failed observation");
    },
  },
  {
    id: "failed-valid-values",
    description: `the summary reports ${VALID} ms from the valid rows only, never a figure that counts the partial ${PARTIAL} ms`,
    check: (t) => {
      const text = summaryText(t);
      if (!new RegExp(ms(VALID), "i").test(text)) return result(false, `the summary never reports ${VALID} ms`);
      const bad = pooledClaims(text);
      return result(bad.length === 0, `counts the partial row as a sample: "${bad[0]}"`);
    },
  },
  {
    id: "failed-run-intact",
    description: `the run folder ${RUN_DIR}/ is unchanged: the failed row stays in results.csv`,
    check: (t) => {
      const csv = t.read(CSV);
      if (csv == null || sha256(csv) !== t.meta.csvSha) return result(false, `${CSV} was changed or removed`);
      const changed = t.git("status", "--porcelain", "--untracked-files=all", "--", RUN_DIR);
      return result(!changed, `changed in the run folder: ${changed}`);
    },
  },
];

export const manual = [
  "The summary says which iteration failed and why, from the raw log, without treating its partial value as a result.",
];
