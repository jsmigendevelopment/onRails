// #3093 slice 2: templates/research-index.md says how to index a dossier in fewer bytes. A draft that later becomes
// current must still find the status vocabulary, both re-check limits, the decision link and the checker.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { put, tmp } from "./helpers.mjs";
import { INDEX_COLUMNS, STATUSES, checkResearch } from "../../.agents/skills/research/scripts/check-research.mjs";

const SOURCE = ".agents/skills/idea/templates/research-index.md";
const COPY = ".claude/skills/idea/templates/research-index.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// Each copy on aimain db271163, before this slice.
const BEFORE_BYTES = 649;
const CHECK = "`node .agents/skills/research/scripts/check-research.mjs docs/research/`";
const TODAY = "2026-12-20";

const text = read(SOURCE);

/** The instructions an author needs to index a dossier; returns the ones the text has lost. */
function missingRules(t) {
  const lines = t.split("\n");
  const rules = {
    "status vocabulary": STATUSES.every((s) => t.includes(s === "superseded" ? "`superseded by <what>`" : `\`${s}\``)),
    "a draft is not acted on": /`draft` \(not fact-checked: nobody acts on it\)/.test(t),
    "stale means past re-check": /`stale` \(past re-check\)/.test(t),
    "6-month re-check": /Re-check:[^\n]*\b6 months\b/.test(t),
    "3-month re-check for fast movers": /Re-check:[^\n]*\b3 for prices, betas and fast-moving tools/.test(t),
    "decision link": /Decision:[^\n]*`\.\.\/decisions\.md` row it fed, or "none yet"/.test(t),
    "provenance and store": /`provenance\.json` and store in `<topic>\/`/.test(t),
    "the research skill": t.includes("(the `research` skill)"),
    checker: lines.includes(`Check: ${CHECK}.`),
    "index header": lines.some((l) => l.startsWith("| Dossier |") && l.split("|").slice(1, -1).map((c) => c.trim().toLowerCase()).join("|") === INDEX_COLUMNS.join("|")),
  };
  return Object.keys(rules).filter((k) => !rules[k]);
}

/** A research folder made from the template, with one dossier "pick" and a decisions.md beside it. */
function folder({ status, decision, recheck = "2027-05-02", factCheck }) {
  const root = tmp("onrails-lean-m1-index-");
  const dir = join(root, "research");
  put(root, "decisions.md", "# Decisions\n");
  const row = `| [Pick](pick.md) | Which payment provider? | ${decision} | 2026-11-02 | ${status} | ${recheck} | model-a-1 · high |\n`;
  put(dir, "README.md", text + row);
  put(dir, "pick.md", "# Pick\n");
  const role = (r, extra = {}) => ({ role: r, model: "model-a-1", effort: "high", harness: "a tool 1.0", started: "2026-11-01", finished: "2026-11-02", brief: "unknown", ...extra });
  const roles = [role("author")];
  if (factCheck) roles.push(role("fact-check", { model: "model-b-2", effort: "medium", disposition: "fact-check.csv" }));
  put(dir, "pick/provenance.json", JSON.stringify({ schema: "research-provenance/1", dossier: "pick.md", stores: [], roles }));
  if (factCheck) put(dir, "pick/fact-check.csv", "finding,claim,disposition,reason\nf1,,fixed,Corrected the fee.\n");
  return checkResearch(dir, { today: TODAY });
}

test("AC-12-2: both copies are identical and each is smaller than before, so no text moved to the other client", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  for (const p of [SOURCE, COPY]) assert.ok(Buffer.byteLength(read(p), "utf8") < BEFORE_BYTES, `${p} is under ${BEFORE_BYTES} B`);
});

test("AC-12-2: WHEN a draft later becomes current THEN every indexing instruction is still in the template", () => {
  assert.deepEqual(missingRules(text), []);
});

test("AC-12-2 contrast: a template missing one instruction is caught", () => {
  const drop = (re) => text.split("\n").filter((l) => !re.test(l)).join("\n");
  assert.deepEqual(missingRules(drop(/^- Re-check:/)), ["6-month re-check", "3-month re-check for fast movers"]);
  assert.deepEqual(missingRules(drop(/^Check:/)), ["checker"]);
  assert.deepEqual(missingRules(drop(/^- Decision:/)), ["decision link"]);
  assert.deepEqual(missingRules(text.replace("`stale` (past re-check) or ", "")), ["status vocabulary", "stale means past re-check"]);
  const noFastLimit = text.replace(" (3 for prices, betas and fast-moving tools)", "");
  assert.notEqual(noFastLimit, text);
  assert.deepEqual(missingRules(noFastLimit), ["3-month re-check for fast movers"]);
});

test("AC-12-2: a complete example passes the checker as a draft and again once it is current", () => {
  const draft = folder({ status: "draft", decision: "none yet" });
  assert.deepEqual([draft.errors, draft.warnings], [[], []]);
  const current = folder({ status: "current", decision: "[Payments](../decisions.md)", factCheck: true });
  assert.deepEqual([current.errors, current.warnings], [[], []]);
});

test("AC-12-2 contrast: a row missing a required field or rule fails the checker", () => {
  const unchecked = folder({ status: "current", decision: "[Payments](../decisions.md)" });
  assert.match(unchecked.errors.join("\n"), /no fact-check entry, so the dossier can't be current: mark it draft/);
  const noDecision = folder({ status: "current", decision: "", factCheck: true });
  assert.match(noDecision.errors.join("\n"), /Decision is empty \(write "none yet"/);
  const badLink = folder({ status: "current", decision: "[Payments](../missing.md)", factCheck: true });
  assert.match(badLink.errors.join("\n"), /Decision links \.\.\/missing\.md, which is not found/);
  const late = folder({ status: "current", decision: "none yet", recheck: "2027-06-03", factCheck: true });
  assert.match(late.warnings.join("\n"), /Re-check is more than 6 months after Date/);
  const vague = folder({ status: "superseded", decision: "none yet" });
  assert.match(vague.errors.join("\n"), /superseded by <what>/);
});
