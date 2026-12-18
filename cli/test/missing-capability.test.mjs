// #1661: a missing capability is a tool problem, and a permission check's no is a limit (decisions 1669-1, 1669-2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";
import { fileProblem } from "../../.agents/skills/coordinate/scripts/decision-signoff.mjs";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const skill = read(".agents/skills/ask/SKILL.md");
const agents = read("AGENTS.md");
const full = read(".agents/skills/automation/references/full.md");
const section = skill.split("## Try before you block")[1].split("\n## ")[0];
const paragraph = section.split("**A missing capability is a tool problem**")[1].split("\n**Sandbox blockers**")[0];
const rule11 = agents.split("\n").find((l) => l.startsWith("11. "));
const blockedTools = read(".agents/skills/ask/references/agent-rules.md")
  .split("\n## Blocked tools and rate limits\n")[1]?.split("\n## ")[0].trim();
const exceptions = full.split("## The only exceptions")[1].split("\n## ")[0];
const step1 = section.split("\n").find((l) => l.startsWith("1. "));

test("AC-1661-1: a missing API, tool or service is a tool problem; take another API or tool and report it in the same turn", () => {
  assert.match(paragraph, /an API this session can't call \(GraphQL answering 403\), a missing tool or binary, a service that is down/);
  assert.match(paragraph, /use another API \(REST where GraphQL is refused\) or another tool that reaches the same end/);
  assert.match(paragraph, /\*\*Report it\*\* as a tool problem, in the same turn/);
});

test("AC-1661-2: a missing capability is never a decision row, a hold or the person's rule", () => {
  assert.match(paragraph, /\*\*Never record it as the person's rule\.\*\* No decision row or file, no hold/);
  assert.match(paragraph, /Only the person's own words make a rule \(rule 16\)/);
});

test("AC-1661-3: a permission check's no, a hook's block and an open prompt are limits; the message is posted", () => {
  assert.match(paragraph, /a permission check's no, a hook's block, an open permission or trust prompt/);
  assert.match(paragraph, /Stop that action, post the exact message in the same turn/);
  // #1903 replaced "The one exception is ..." with the exceptions of decisions 1669-2 and 1894-1 (AC-1903-1).
  assert.match(paragraph, /The exceptions, each once and reported: a hook whose own message says how to do the step safely \(decision 1669-2, below\)/);
});

test("AC-1661-4: a command is never reworded or disguised to get past a check", () => {
  assert.match(paragraph, /Never reword or disguise a command to get it past a check/);
});

test("AC-1661-5: rule 11 leads to the instructions that keep a missing capability from becoming the person's rule", () => {
  assert.match(rule11, /\.agents\/skills\/ask\/references\/agent-rules\.md#blocked-tools-and-rate-limits\)/);
  assert.match(blockedTools, /A missing capability is a tool problem, never the person's rule \(`ask`, "Try before you block"\)\./);
});

test("AC-1661-6: the ⏳ row says who answers an unclear issue on Full", () => {
  const row = skill.split("\n").find((l) => l.startsWith("| ⏳ **Decision**"));
  assert.match(row, /An unclear issue \(on Full, the PM or CTO answers it: `automation`'s `references\/full\.md`\)\./);
});

test("AC-1661-7: the synced copies match", () => {
  const sync = spawnSync(process.execPath, [new URL("scripts/sync-skills.mjs", root).pathname, "--check"], { cwd: new URL(root).pathname, encoding: "utf8", env: safeEnv() });
  assert.equal(sync.status, 0, sync.stdout + sync.stderr);
});

test("AC-1661-9: after a permission check's no, stop and ask the person, take no other tool or session, on Full too", () => {
  assert.match(paragraph, /After a permission check's no, stop and ask the person/);
  assert.match(paragraph, /Don't take another tool or another session to the same action, and don't try it another way/);
  assert.match(paragraph, /On Full, the same: the action is parked, never waited on, and other work goes on/);
  assert.match(paragraph, /never written as the person's rule/);
});

test("AC-1661-10: the blocked-tools instructions and the only exceptions each name a permission check's no as a limit that is asked", () => {
  assert.match(blockedTools, /A permission check's no is a limit: stop that action and ask the person, with no retry \(decision 1669-1\); on Full the same, parked and never waited on\./);
  assert.match(exceptions, /- \*\*A permission check's no:\*\* that action is parked and the person is asked \(decision 1669-1\)\. Other work goes on\./);
});

test("AC-1661-12: the blocked-tools instructions and step 1 allow one plain retry for a tool fault and none for a refused command", () => {
  assert.doesNotMatch(blockedTools, /a denied command gets one plain retry/);
  assert.match(blockedTools, /\(a command that failed on a tool fault gets one plain retry; one that a permission check refused gets none\)/);
  assert.doesNotMatch(step1, /A command was denied\?/);
  assert.match(step1, /failed on a tool fault \(a timeout, a network error, a service's error\)\? Run it again once as one plain command, or with another tool/);
  assert.match(step1, /A command that a permission check refused is neither run again nor tried with another tool/);
});

test("AC-1661-13: a hook that says the safe way is followed once and reported with the command, the message and the action", () => {
  assert.match(paragraph, /When a safety hook's own message says how to do the step safely, do exactly that, and report it in the same turn: the command, the hook's message and what you did/);
  assert.match(blockedTools, /When a hook's own message says how to do the step safely, do exactly that, once, and report it \(decision 1669-2\)\./);
});

test("AC-1661-14: a second refusal and an unanswered prompt stop the step; never drop the part, switch, or change a hook", () => {
  assert.match(paragraph, /A second refusal of the same step stops that step and goes to the person/);
  assert.match(paragraph, /a prompt that is denied or closes unanswered, still stop and go to the person/);
  assert.match(paragraph, /Never drop the refused part and run the rest, switch tools or sessions to get past a refusal, or change or turn off a hook/);
});

const FILES = {
  "docs/decisions/1669-1.md": [
    "# Decision 1669-1",
    "- **Date:** 2026-12-07",
    "- **Decision:** When a permission check refuses an agent's action, the agent stops that action and asks the person. It doesn't reword the command, take another tool or another session to the same action, or try it another way. Other work goes on. A session that waits on a permission or trust prompt is named and reported within one sweep, and is not restarted somewhere else to avoid the prompt. A refusal is recorded as the tool's, with its date, never as a rule of the person's.",
    "- **Options considered:** the three on #1669: (1) a no is a limit; (2) another route the job already has; (3) route around it.",
    "- **Why:** The owner chose option 1. The owner's message of 2026-12-07, as an agent relayed it word for word in comment 7482904820 on #1669: \"When an agent is refused permission, may it try another way? My answer: Agents must stop and ask me when permission is refused\".",
    "- **Originator:** person",
    "- **Signed off:** CTO cto-takeover-2-20261207",
  ],
  "docs/decisions/1669-2.md": [
    "# Decision 1669-2",
    "- **Date:** 2026-12-07",
    "- **Decision:** When a safety hook's own message says how to do a step safely, an agent may do exactly that, and must report it. Any other refusal still stops and goes to the person, including a permission prompt the person denies. This adds to decision 1669-1 and doesn't replace it.",
    "- **Options considered:** the two the owner was shown: (1) \"Yes, and report it\"; (2) \"No, always ask me\".",
    "- **Why:** The owner chose option 1. The owner's message of 2026-12-07, as an agent relayed it in comment 7502274316 on #1669: \"Yes, and report it\", in answer to \"When a hook says how to do a step safely, may agents do that and report it\".",
    "- **Originator:** person",
    "- **Signed off:** CTO cto-takeover-2-20261207",
  ],
};

for (const [id, ac] of [["1669-1", "AC-1661-11"], ["1669-2", "AC-1661-15"]]) {
  test(`${ac}: docs/decisions/${id}.md holds the lines from the issue, and the sign-off check accepts it`, () => {
    const path = `docs/decisions/${id}.md`;
    const lines = read(path).split("\n");
    for (const line of FILES[path]) assert.ok(lines.includes(line), `missing line: ${line.slice(0, 60)}`);
    assert.equal(fileProblem(read(path)), null);
  });
}

test("AC-1661-16: the approval scan uses the new entry and flags nothing", async () => {
  const { ALLOWED, scan, mdFiles } = await import("./approval-scan.mjs");
  const entry = ALLOWED.find(([file, words]) => file === ".agents/skills/ask/SKILL.md" && words === "After a permission check's no, stop and ask the person");
  assert.ok(entry, "the entry is in ALLOWED");
  const { found, used } = scan(["AGENTS.md", ...mdFiles(".agents/skills")]);
  assert.deepEqual(found, []);
  assert.ok(used.has(entry));
});

test("AC-1661-17: the line that holds the entry's words also names decision 1669-1", () => {
  const line = skill.split("\n").find((l) => l.includes("After a permission check's no, stop and ask the person"));
  assert.match(line, /decision 1669-1/);
});

// #1894: three more refusals an agent handles itself, once, and reports (decision 1894-1).
test("AC-1894-1: WHEN the blocked-tools instructions are read THEN one sentence cites decision 1894-1 and names the cannot-parse retry, the file-tool edit and the write-to-a-file-once case", () => {
  const sentence = blockedTools.split("(decision 1669-2). ")[1] ?? "";
  assert.match(sentence, /\(decision 1894-1\)/);
  assert.doesNotMatch(sentence.slice(0, -1), /\. /, "one sentence");
  assert.ok(sentence.endsWith("."), "the sentence ends the blocked-tools instructions");
  assert.match(sentence, /`cannot-parse`/);
  assert.match(sentence, /with the file tool/);
  assert.match(sentence, /into a file first/);
  // Keep the limits together so the instructions linked from AGENTS.md cannot broaden the exceptions.
  assert.match(sentence, /each once and reported/);
  assert.match(sentence, /stop at a second refusal of the same step/);
  assert.match(sentence, /a `cannot-parse` refusal of a read-only command or of the project's own lint, typecheck or tests/);
  assert.doesNotMatch(sentence, /project check|\bbuild\b/, "the retry covers lint, typecheck and tests, not every check");
  assert.match(sentence, /a script that edits only the project's own files, never hook or permission files/);
  assert.match(sentence, /only for a script or file text typed into a command/);
  assert.match(sentence, /for an ordinary command, such as a search, stop that step and ask the person/);
});

test("AC-1894-2: WHEN docs/decisions/1894-1.md is read THEN its originator is the person, it quotes \"Yes to all twelve\" and the three items, and it names what stays excluded", () => {
  const path = "docs/decisions/1894-1.md";
  assert.ok(existsSync(new URL(path, root)), `${path} exists`);
  const text = read(path);
  assert.ok(text.split("\n").includes("- **Originator:** person"));
  assert.match(text, /"Yes to all twelve"/);
  assert.match(text, /comment 7631375355 on #1228/);
  assert.match(text, /\(1\) After a `cannot-parse` refusal of a read-only command, or of the project's own lint, typecheck or tests, retry that step once in a simpler form\./);
  assert.match(text, /\(2\) When a hook refuses a script that only edits the project's own files, make the same edit with the file tool instead; hook and permission files are excluded\./);
  assert.match(text, /\(3\) When a hook says to put something in a file first, do that once for a script or file text typed into a command; for an ordinary command, such as a search, stop and ask the owner\./);
  assert.match(text, /Still excluded: a second refusal of the same step stops; a permission check's no goes to the owner; installs, files outside the checkout, hook and permission files, and anything that sends data out\./);
  assert.match(text, /This narrows decision 1669-2 and doesn't replace decision 1669-1\./);
  assert.equal(fileProblem(text), null);
});

// #1903: `ask`'s "Try before you block" agrees with decision 1894-1.
const bullet = (label) => paragraph.split("\n").find((l) => l.startsWith(`- **${label}`)) ?? "";

test("AC-1903-1: WHEN ask/SKILL.md \"Try before you block\" is read THEN it cites decision 1894-1 and no longer says \"the one exception\"", () => {
  const line = bullet("What doesn't count:**");
  assert.match(line, /\(decision 1669-2, below\), and decision 1894-1's three:/);
  assert.match(line, /retry a `cannot-parse` refusal of a read-only command or of the project's own lint, typecheck or tests in a simpler form/);
  assert.match(line, /; make the edit with the file tool when a hook refuses a script that only edits the project's own files, never for hook or permission files;/);
  assert.match(line, /put a script or file text typed into a command into a file first when a hook says so/);
  assert.doesNotMatch(paragraph, /the one exception/i);
});

test("AC-1903-2: WHEN its hook-safe-way line is read THEN it says an ordinary command, such as a search, stops and goes to the person", () => {
  const line = bullet("A hook that says the safe way**");
  assert.match(line, /When a hook says to put something in a file first, do that only for a script or file text typed into a command; for an ordinary command, such as a search, stop that step and ask the person, as after a permission check's no \(decision 1894-1\)\./);
});

test("AC-1903-3: WHEN its \"Once per step\" line is read THEN a second refusal still stops, and the file-tool edit is the only allowed switch, never for hook or permission files", () => {
  const line = bullet("Once per step.**");
  assert.match(line, /A second refusal of the same step stops that step and goes to the person/);
  assert.match(line, /The one allowed switch is decision 1894-1's file-tool edit: when a hook refuses a script that only edits the project's own files, make that edit with the file tool, never for hook or permission files\./);
});

test("AC-1903-4: WHEN the approval scan reads the changed lines THEN none of them asks, and the scan flags nothing", async () => {
  const { scan, mdFiles, unconditionalAsks } = await import("./approval-scan.mjs");
  for (const label of ["What doesn't count:**", "A hook that says the safe way**", "Once per step.**"]) {
    assert.match(bullet(label), /decision 1894-1/, `${label} is the changed line`);
    assert.deepEqual(unconditionalAsks(bullet(label)), [], label);
  }
  assert.deepEqual(scan(["AGENTS.md", ...mdFiles(".agents/skills")]).found, []);
});
