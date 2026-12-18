// #2557: rule 16's lookup lives at the decision point (ask's step 0 and agent-rules.md's "Standing decisions"), and
// both resolve a replaced row to the current one before anything acts on it. The tests walk both references with one
// superseded example, using the search each reference prints, and check the always-stop exception is still there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { read } from "./approval-scan.mjs";

const RULES = ".agents/skills/ask/references/agent-rules.md";
const ASK = ".agents/skills/ask/SKILL.md";
const COPIES = ["", "plugin/cli/kit/files/core/"].flatMap((root) => [".agents", ".claude"].map((dir) => `${root}${dir}/skills/ask/`));

const step0 = (ask) => ask.slice(ask.indexOf("0. **Is it already answered?**"), ask.indexOf("1. **Pick the level**"));
const standing = (rules) => rules.split("## Standing decisions\n")[1]?.split("\n## ")[0] ?? "";

// The supersession search a reference prints, as a JS regex for one id. Its ERE pattern is valid JS as written.
function replacesSearch(text) {
  const pattern = text.match(/`grep -rnE "(Replaces decision <id>[^"]*)" docs\/decisions\.md docs\/decisions\/`/)?.[1];
  assert.ok(pattern, "the reference prints the supersession search");
  return (id) => new RegExp(pattern.replace("<id>", id), "m");
}

// One superseded example: 12-1 (the person's "merge without waiting") is replaced by 12-2, which 12-3 replaces.
// 12-10 replaces 12-11, a decoy that must not count as replacing 12-1.
const FIXTURE = {
  "docs/decisions.md": "| 12-1 | Merge without waiting for me | person |\n| 12-10 | Replaces decision 12-11. Use pnpm | person |\n",
  "docs/decisions/12-2.md": "# 12-2\nReplaces decision 12-1. Wait for my review before merging.\nOriginator: person\n",
  "docs/decisions/12-3.md": "# 12-3\nReplaces decision 12-2: merge after the review passes.\nOriginator: person\n",
};

// Follow the reference's own search from a row to the one nothing replaces.
function currentRow(search, id) {
  const seen = new Set();
  for (;;) {
    assert.ok(!seen.has(id), `replacement loop at ${id}`);
    seen.add(id);
    const hit = Object.entries(FIXTURE).find(([, text]) => search(id).test(text));
    if (!hit) return id;
    id = hit[0].match(/(\d+-\d+)\.md$/)[1];
  }
}

test("AC-2557-1: WHEN an agent follows the decision gate with an older replaced row THEN the on-demand path resolves the current row before using it", () => {
  const places = { [`${ASK} step 0`]: step0(read(ASK)), [`${RULES} Standing decisions`]: standing(read(RULES)) };
  for (const [name, text] of Object.entries(places)) {
    const replaced = text.search(/\*\*(Replaced\? It lifts nothing|A replaced row or file lifts nothing)\.\*\*/);
    const acts = text.search(/Don't ask[.:]/);
    assert.ok(replaced >= 0 && acts >= 0, `${name}: has both the supersession check and the act step`);
    const resolves = Math.min(...[text.indexOf("First resolve the current row"), replaced].filter((i) => i >= 0));
    assert.ok(resolves < acts, `${name}: resolves the current row before acting`);
    assert.match(text, /Repeat for the newer one until nothing replaces it/, `${name}: follows a chain of replacements`);
    assert.equal(currentRow(replacesSearch(text), "12-1"), "12-3", `${name}: 12-1 resolves to 12-3, not the 12-10 decoy`);
    assert.match(text, /\*\*(An item on the always-stop list\*\* is never lifted by a row|Never an always-stop item\.\*\* No row lifts one)/, `${name}: the always-stop exception is still reachable`);
  }
  assert.match(step0(read(ASK)), /Rule 16 \(`references\/agent-rules\.md`, "Standing decisions"\)/, "step 0 points at the on-demand reference");
});

test("#2557: AGENTS.md keeps rule 16 to a link, and every copy of ask ships the same lookup", () => {
  const rule = read("AGENTS.md").split("\n").find((line) => line.startsWith("16. ")) ?? "";
  assert.ok(rule.includes("(.agents/skills/ask/references/agent-rules.md#standing-decisions)"), "rule 16 links to the reference");
  assert.doesNotMatch(rule, /Replaces decision/, "the lookup itself stays out of the always-loaded file");
  for (const copy of COPIES) {
    assert.equal(read(`${copy}SKILL.md`), read(ASK), `${copy}SKILL.md`);
    assert.equal(read(`${copy}references/agent-rules.md`), read(RULES), `${copy}references/agent-rules.md`);
  }
});
