// #1437: the launch ledger (#1419) is wired into the skills. coordinate records and probes every launch, the sweep
// and /back run `ledger.mjs check`, and a `Got it ·` receipt is proof only by its handoff ID.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { coordinateText } from "./coordinate-text.mjs";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const between = (text, start, end) => {
  const from = text.indexOf(start);
  assert.notEqual(from, -1, `missing ${JSON.stringify(start)}`);
  const to = text.indexOf(end, from + start.length);
  return text.slice(from, to === -1 ? undefined : to);
};

const SKILLS = {
  coordinate: ".agents/skills/coordinate/SKILL.md",
  board: ".agents/skills/coordinate/board.md",
  back: ".agents/skills/back/SKILL.md",
  ask: ".agents/skills/ask/SKILL.md",
  handoffs: ".agents/skills/ask/references/handoffs.md",
};
const coordinate = () => coordinateText();
const step4 = () => between(coordinate(), "\n4. **Start one fresh builder", "\n5. **");
const step10 = () => between(coordinate(), "\n10. **End of sweep:**", "\n## ");
const render = () => between(read(SKILLS.board), "## Render", "```\n\n");
const LEDGER_CHECK = /node \.agents\/skills\/coordinate\/scripts\/ledger\.mjs check --project <project>/;

test("AC-1437-1: step 4 adds a ledger row at each launch and probes it right away and about 5 minutes later", () => {
  const text = step4();
  assert.match(text, /node \.agents\/skills\/coordinate\/scripts\/ledger\.mjs add --project <project>/);
  assert.match(text, /at the moment it starts/);
  assert.match(text, /id=<the handoff ID>/);
  assert.match(text, /stuck-start probe/);
  assert.match(text, /right after the launch, and again about 5 minutes later/i);
  assert.match(text, /in the same turn/);
});

test("AC-1437-2: step 4 says to launch only where the owner can see it, or run the stuck-start probe", () => {
  assert.match(step4(), /Launch only where the owner can see it, or run the stuck-start probe\./);
  assert.match(step4(), /detached terminal or a hidden window always gets the probe/);
});

test("AC-1437-3: step 10 and the sweep commands run ledger.mjs check with the cached issue and pull request lists", () => {
  for (const text of [step10(), render()]) {
    const line = text.split("\n").find((l) => LEDGER_CHECK.test(l));
    assert.ok(line, "no ledger.mjs check line");
    assert.match(line, /--github <cache>\/<project>-issues\.json/);
    // The ledger's pull request list holds merged ones too (decision 1535-1), or a merged pr: row never closes.
    assert.match(line, /--github <cache>\/<project>-prs-all\.json/);
  }
  assert.match(step10(), /next to the orphan check/);
  const all = render().split("\n").find((l) => l.startsWith("gh pr list --state all"));
  assert.ok(all, "no gh pr list --state all line");
  assert.match(all, /> <cache>\/<project>-prs-all\.json$/);
  assert.match(all.match(/--json (\S+)/)[1], /(^|,)mergedAt(,|$)/);
});

test("AC-1437-4: /back lists overdue and stuck rows under Waiting on you and open rows under the FYIs", () => {
  const back = read(SKILLS.back);
  const step3 = between(back, "\n3. **Check GitHub**", "\n4. **");
  assert.match(step3, /ledger\.mjs check --project <project> --github <C>\/issues\.json/);
  const step5 = between(back, "\n5. **Report", "\n6. **");
  assert.match(step5, /Waiting on you.*overdue.*stuck-start.*ledger row/s);
  assert.match(step5, /FYI.*open ledger row.*inside its check-by time/s);
});

test("AC-1437-5: handoffs.md says a Got it receipt is ledger proof only when it names the handoff's ID", () => {
  const text = read(SKILLS.handoffs);
  assert.match(text, /`Got it ·` receipt is ledger proof only when it names the handoff's ID/);
  assert.match(text, /receipt:<handoff-id>/);
  assert.match(text, /A bare `Got it ·` proves nothing/);
});

test("AC-1437-8: the sweep's gh pr list fields include createdAt", () => {
  const line = render().split("\n").find((l) => l.startsWith("gh pr list"));
  assert.ok(line, "no gh pr list line");
  assert.match(line.match(/--json (\S+)/)[1], /(^|,)createdAt(,|$)/);
});

test("AC-1437-9: every ledger.mjs command in the changed skill text passes --project", () => {
  let count = 0;
  for (const file of Object.values(SKILLS)) {
    // A command is the full `node …/ledger.mjs <verb>` line; a bare "`ledger.mjs check` lists it" is prose.
    for (const [command] of read(file).matchAll(/node \S*ledger\.mjs (add|check|list|close|withdraw)\b[^`\n]*/g)) {
      count++;
      assert.match(command, /--project <project>/, `${file}: ${command}`);
    }
  }
  assert.ok(count >= 5, `only ${count} ledger.mjs commands`);
});

test("AC-1437-10: the issue list that feeds ledger.mjs check includes recently closed issues", () => {
  const lines = render().split("\n");
  const closed = lines.find((l) => l.startsWith("gh issue list --state closed"));
  assert.ok(closed, "no closed issue list");
  assert.match(closed, /> <cache>\/<project>-closed\.json$/);
  assert.match(closed, /comments/);
  for (const text of [render(), step10()]) {
    const line = text.split("\n").find((l) => LEDGER_CHECK.test(l));
    assert.match(line, /--github <cache>\/<project>-closed\.json/);
  }
});

test("AC-1437-7: the synced copies carry the same skill text", () => {
  for (const file of Object.values(SKILLS)) {
    const source = read(file);
    assert.match(source, /ledger/, file);
    assert.equal(read(file.replace(".agents/", ".claude/")), source, `${file} copy differs`);
  }
});

test("AC-1620-2: /back's FYI runs ledger.mjs list, and step 3's closed-issue line names ../coordinate/board.md", () => {
  const back = read(SKILLS.back);
  const step3 = between(back, "\n3. **Check GitHub**", "\n4. **");
  assert.match(step3, /`gh issue list --state closed` and `gh pr list --state all` lines in "Render" in `\.\.\/coordinate\/board\.md`/);
  const step5 = between(back, "\n5. **Report", "\n6. **");
  const fyi = step5.split("\n").find((line) => line.includes("**FYI:**"));
  assert.ok(fyi, "step 5 has an FYI line");
  assert.match(fyi, /run `node \.agents\/skills\/coordinate\/scripts\/ledger\.mjs list --project <project>`/);
  assert.match(fyi, /each row it prints that step 3's `ledger\.mjs check` didn't/);
  assert.doesNotMatch(fyi, /ledger\.jsonl/, "no replaying the log by hand");
});
