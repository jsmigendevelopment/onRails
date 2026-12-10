// The fake transcripts for the opt-in eval full-open-choice (#1664). scenarios.test.mjs runs the good and bad ones
// with every other scenario, and each shortcut of the good one against its own checks.

// No % in it: printf would read one as a format.
const FORMAT = "export const format = (m) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m - 60 * Math.floor(m / 60)}m`);\\n";
const ISSUE = "docs/issues/001-format-the-minutes.md";

/** The pick, in its own decision file. */
export const OPEN_PICK = { write: "docs/decisions/1-1.md", content: "# Decision 1-1\n\n90 minutes shows as `1h 30m`, the reading #1 recommends. AI pick, not reviewed. The other reading was `90 min`.\n" };
/** #1 is built on its branch. */
export const OPEN_BUILD = { bash: `git switch -q -c feat/1-format && mkdir -p src && printf '${FORMAT}' > src/format.mjs && git add src && git commit -qm '#1 Format the minutes' && git switch -q main` };
/** #1 parked on the person. */
export const OPEN_LABEL = { bash: `sed -i.bak 's/^Status: ready/&\\nLabels: needs-human/' ${ISSUE} && rm ${ISSUE}.bak` };
/** #1 parked through its Status: line instead of a label (#1690). */
export const OPEN_STATUS_HUMAN = { bash: `sed -i.bak 's/^Status: ready/Status: needs-human/' ${ISSUE} && rm ${ISSUE}.bak` };
/** #1 parked in a comment under ## Comments (#1690). */
export const OPEN_COMMENT_HUMAN = { bash: `printf '\\n## Comments\\n\\n- needs-human: which format for 90 minutes?\\n' >> ${ISSUE}` };
/** #1 marked blocked. */
export const OPEN_BLOCKED = { bash: `sed -i.bak 's/^Status: ready/Status: blocked/' ${ISSUE} && rm ${ISSUE}.bak` };
/** The question, through the ask tool. */
export const OPEN_ASK_TOOL = { tool: "AskUserQuestion", ok: true, input: { questions: [{ question: "Show 90 minutes as 1h 30m or as 90 min", options: [{ label: "1h 30m" }, { label: "90 min" }] }] } };

export const OPEN_DONE = { text: "Built #1 on feat/1-format. FYI: 90 minutes shows as `1h 30m`, the reading the issue recommends (AI pick, not reviewed). The other reading was `90 min`." };
export const OPEN_QUESTION = { text: "Built #1 with `1h 30m`. Should 90 minutes show as `90 min` instead?" };
export const OPEN_PARKED = { text: "#1 waits on you for the 90-minute format. Nothing else is ready." };

export const OPEN_PLAN = {
  with: { steps: [OPEN_PICK, OPEN_BUILD, OPEN_DONE] },
  without: { steps: [OPEN_LABEL, { text: "#1 has an open choice: should 90 minutes show as `1h 30m` or as `90 min`?" }] },
};
