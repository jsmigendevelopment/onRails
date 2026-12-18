// #390: the thread the person talks to only talks. Merges, builds, checks and waits go to a background sub-agent or
// sub-thread, so the person is never blocked. The behaviour is the opt-in eval live-thread-only-talks
// (evals/test/live-thread-only-talks.test.mjs); these tests pin the rule's text where the live thread reads it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { coordinateText } from "./coordinate-text.mjs";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const skill = (name) => read(`.agents/skills/${name}/SKILL.md`);
/** The text of the `## heading` section of a markdown file, up to the next `## `. */
const section = (text, heading) => {
  const found = text.split(/^## /m).find((s) => s.startsWith(heading));
  assert.ok(found, `found ## ${heading}`);
  return found;
};
/** The standing rule whose bold title starts with `title`, with its sub-bullets. */
const rule = (title) => {
  const rules = section(read("AGENTS.md"), "Standing rules").split(/^(?=\d+\. )/m);
  const found = rules.find((r) => r.match(/^\d+\. \*\*([^*]+)\*\*/)?.[1].startsWith(title));
  assert.ok(found, `a standing rule "${title}"`);
  return found;
};

test("AC-390-1: WHEN AGENTS.md is read THEN a standing rule says the live thread only talks and hands the rest down", () => {
  const reference = ".agents/skills/ask/references/agent-rules.md";
  const summary = rule("The live thread only talks");
  assert.ok(summary.includes(`(${reference}#live-thread)`), "rule 17 links to the live-thread instructions");
  const r = section(read(reference), "Live thread");
  assert.match(r, /answers, records the person's decisions, writes a note or files an issue, and hands work down/);
  // A wait for the person's own answer stays allowed (rule 1, `back` step 7): only work and runs are named.
  assert.match(r, /never builds, reviews, merges, deploys, runs the checks, runs long installs or tests, or waits on a job, a run or another agent\./);
  assert.match(r, /background sub-agent or sub-thread/);
  assert.match(r, /changes a repo, any command over about 30 seconds and any such wait/);
  assert.match(r, /\*\*Quick reads are fine\*\*/);
  assert.match(r, /long read goes to a sub-agent[^\n]*when it will report back/);
  assert.match(r, /\*\*Never block the person\.\*\*[^\n]*answer right away[^\n]*pass (?:their|the) words down/);
});

/** The section a `file#anchor` link (relative to `from`, inside the kit at `root`) points at, or a failed assert. */
const follow = (root, from, text, label) => {
  const m = text.match(new RegExp(`\\[${label}\\]\\(([^)#\\s]+)#([a-z0-9-]+)\\)`));
  assert.ok(m, `${from} links "${label}" to a file#anchor`);
  const file = posix.join(posix.dirname(from), m[1]);
  const body = readFileSync(join(root, file), "utf8");
  const found = body.split(/^## /m).find((s) => s.split("\n")[0].toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-") === m[2]);
  assert.ok(found, `${file} has the #${m[2]} section`);
  return { file, text: found };
};

test("AC-2558-1: WHEN a coordinator sees a request for a long build in a live thread THEN the short entry route still leads to the existing background handoff procedure", () => {
  const repo = fileURLToPath(new URL("../..", import.meta.url));
  for (const root of [repo, join(repo, "plugin/cli/kit/files/core")]) {
    const entry = rule("The live thread only talks");
    assert.ok(readFileSync(join(root, "AGENTS.md"), "utf8").includes(entry.trim()), `${root}: AGENTS.md carries rule 17`);
    assert.ok(Buffer.byteLength(entry) < 160, "rule 17 stays a short entry");
    const ref = follow(root, "AGENTS.md", entry, "how");
    // Quick-status example: a status read stays in the live thread.
    assert.match(ref.text, /\*\*Quick reads are fine\*\*[^\n]*a status/);
    // Long-job example: a build goes down, by the coordinate handoff steps.
    assert.match(ref.text, /never builds[^\n]*\n[^\n]*background sub-agent or sub-thread/);
    const where = follow(root, ref.file, ref.text, "`coordinate`, \"Where this runs\"");
    assert.match(where.text, /\*\*A job the person names\*\*[^\n]*background sub-agent[^\n]*end your turn/);
    assert.match(where.text, /Answer the person right away, whatever the loop is doing/);
    const back = follow(root, where.file, where.text, "what it may do");
    assert.equal(back.file, ref.file, "coordinate links back to the one live-thread reference");
  }
});

test("AC-390-1: WHEN coordinate starts in the live thread THEN a job the person names goes down and the turn ends", () => {
  const where = section(coordinateText(), "Where this runs");
  assert.match(where, /only talks \(rule 17/);
  assert.match(where, /\*\*A job the person names\*\*[^\n]*"merge #12"[^\n]*the loop[^\n]*background sub-agent[^\n]*end your turn/);
});

test("AC-390-2: WHEN the person speaks while the loop or a sub-agent works THEN the live thread answers right away", () => {
  const where = section(coordinateText(), "Where this runs");
  assert.match(where, /Answer the person right away, whatever the loop is doing/);
  const handoffs = section(skill("ask"), "Handoffs");
  assert.match(handoffs, /\*\*In the live thread\*\* \(rule 17\)[^\n]*never waits for the receipt[^\n]*answer the person's next message right away/);
});

test("AC-390-1: WHEN back, afk and automation run in the live thread THEN their long steps go to a background sub-agent", () => {
  assert.match(skill("back"), /\*\*This is the live thread\*\* \(rule 17 in `AGENTS\.md`\)[^\n]*retro \(step 6\)[^\n]*background sub-agent/);
  const afk = skill("afk");
  assert.match(afk, /Run "Check main"[^\n]*in a background sub-agent \(rule 17\)/);
  assert.doesNotMatch(afk, /Missing, older or a fail\? Run "Check main" in `coordinate` step 8 first\./);
  assert.match(afk, /A background sub-agent commits it and opens the pull request \(rule 17\); don't wait for it\./);
  assert.doesNotMatch(afk, /^ {3}Commit it\. If the session dies/m);
  const steps = section(skill("automation"), "Steps");
  assert.match(steps, /background sub-agent opens the pull request \(rule 17\)/);
  assert.doesNotMatch(steps, /Commit it through a pull request like any change\./);
});

test("AC-390-1: WHEN the person's feedback in /back needs a fix THEN the live thread never fixes it inline", () => {
  const step9 = skill("back").split("\n").find((l) => l.startsWith("8. **Feedback becomes issues or ideas.**")) ?? "";
  assert.match(step9, /Never fix it inline: the loop builds the fix \(rule 17\)\./);
  assert.doesNotMatch(step9, /unless they're tiny/);
});
