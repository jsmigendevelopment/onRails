// #2547: both wireframe stages load from idea's references on demand, not from a separate wireframes skill. The test
// installs the plugin's core kit into an empty folder and walks the two stage links from each idea copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { init } from "../src/init.mjs";
import { exists, logger, read, tmp } from "./helpers.mjs";

const coreKitDir = fileURLToPath(new URL("../../plugin/cli/kit/", import.meta.url));
const STAGES = { "references/wireframes-layout.md": /## Stage 1: layout/, "references/wireframes-detail.md": /## Stage 2: detailed UI and UX/ };

test("AC-2547-1: WHEN the design and approval steps are resolved in both kits THEN both stages are reachable from idea without a separate wireframes listing", () => {
  const dir = tmp();
  assert.equal(init(dir, { kitDir: coreKitDir, home: tmp(), log: logger() }), 0);
  for (const kit of [".agents/skills", ".claude/skills"]) {
    assert.ok(!exists(dir, `${kit}/wireframes`), `${kit} lists no wireframes skill`);
    const idea = read(dir, `${kit}/idea/SKILL.md`);
    for (const [link, heading] of Object.entries(STAGES)) {
      assert.ok(idea.includes(`\`${link}\``), `${kit}/idea links ${link}`);
      assert.match(read(dir, `${kit}/idea/${link}`), heading, `${kit}/idea/${link} holds its stage`);
    }
    const approve = idea.split("\n").find((line) => line.startsWith("6. **Approve the wireframes.**"));
    assert.match(approve, /`references\/wireframes-detail\.md`, steps 5 and 6/, `${kit}/idea step 6 points at the approval steps`);
    const detail = read(dir, `${kit}/idea/references/wireframes-detail.md`);
    assert.match(detail, /5\. \*\*Below Full, revise until they say yes\*\*/, "the second stage keeps its approval step");
    assert.match(detail, /`Wireframes approved: <date>, <hash>`/, "the second stage keeps its approval row");
    assert.match(detail, /`Wireframes: AI pick, not reviewed: <date>, <hash>`/, "the second stage keeps the Full row");
  }
});
