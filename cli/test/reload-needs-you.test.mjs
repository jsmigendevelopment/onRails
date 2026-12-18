// #2559: the planner and coordinator reloads carry the Needs you section's link to the notification and handoff guide.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rulesDigest } from "../../.agents/skills/ask/scripts/reload-rules.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const ROOTS = [REPO, join(REPO, "plugin/cli/kit/files/core")];
const ROLES = ["planner", "coordinator"];
const MISSING = "(this section is missing from AGENTS.md)";

/** The digest lines of one section: from its `Title:` line up to the next section's title. */
function sectionLines(lines, title) {
  const start = lines.indexOf(`${title}:`);
  if (start < 0) return [];
  const end = lines.findIndex((line, i) => i > start && /^[^-\d].*:$/.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

/** A GitHub heading anchor: lower case, punctuation dropped, spaces to dashes. */
const slug = (heading) => heading.trim().toLowerCase().replace(/[^\w\s-]/g, "").replace(/\s/g, "-");

test("AC-2559-1: WHEN each affected role reloads after the notification move THEN its digest resolves the notification guide without a missing-section warning", () => {
  for (const root of ROOTS) {
    for (const role of ROLES) {
      const { lines } = rulesDigest(root, role);
      const needsYou = sectionLines(lines, "Needs you");
      const where = `${root} ${role}`;
      assert.ok(needsYou.length > 0, `${where}: the Needs you section has a digest line`);
      assert.ok(!needsYou.some((line) => line.includes(MISSING)), `${where}: no missing-section warning`);
      const links = needsYou.flatMap((line) => [...line.matchAll(/\]\(([^)#]+)#([^)]+)\)/g)]);
      assert.ok(links.length > 0, `${where}: the digest carries a link with an anchor`);
      for (const [, path, anchor] of links) {
        const file = join(root, path);
        assert.ok(existsSync(file), `${where}: ${path} exists`);
        const anchors = readFileSync(file, "utf8").split("\n").filter((l) => /^#+ /.test(l)).map((l) => slug(l.replace(/^#+ /, "")));
        assert.ok(anchors.includes(anchor), `${where}: ${path} has the #${anchor} heading`);
      }
      assert.ok(needsYou.some((line) => line.includes("`ask`") && line.includes("references/handoffs.md")), `${where}: names ask and the handoff guide`);
    }
  }
});
