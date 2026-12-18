// #2555: a service failure in coordinate leads to one reset-time reporting procedure, kept outside the root rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const read = (path) => readFileSync(resolve(REPO, path), "utf8");
const COORDINATE = ".agents/skills/coordinate/SKILL.md";
const fixture = JSON.parse(read("cli/test/fixtures/rate-limit/rate-limit.json"));

/** GitHub's heading anchor: lower case, punctuation dropped, spaces to hyphens. */
const slug = (heading) => heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s/g, "-");

/** The `## ` section of `text` whose anchor is `anchor`, or undefined. */
function sectionByAnchor(text, anchor) {
  return text.split(/\n(?=## )/).find((part) => part.startsWith("## ") && slug(part.split("\n")[0].slice(3)) === anchor);
}

test("AC-2555-1: WHEN the service failure path is followed for a recorded rate-limit response THEN it reaches a single reset-time reporting procedure outside the root rules", () => {
  const bullet = read(COORDINATE).split("\n").find((line) => line.includes("**Rate-limited:**"));
  assert.ok(bullet, "coordinate names the rate-limited case");

  // The recorded response is that case: `remaining` is 0 on either resource, and the reset is the later of the two.
  const { core, graphql } = fixture.resources;
  assert.match(bullet, /`remaining` is 0 on either/);
  assert.ok(core.remaining === 0 || graphql.remaining === 0, "the fixture is rate-limited");
  assert.match(bullet, /until the later of the two `reset` times/);
  assert.equal(new Date(Math.max(core.reset, graphql.reset) * 1000).toISOString(), "2025-12-18T18:30:00.000Z");

  // The bullet links the procedure itself, not the root rule that only points at it.
  assert.doesNotMatch(bullet, /rule 11 in `AGENTS\.md`/);
  const link = bullet.match(/\]\(([^)#\s]+)#([^)\s]+)\)/);
  assert.ok(link, "the bullet links a file and an anchor");
  const target = resolve(REPO, dirname(COORDINATE), link[1]);
  assert.equal(target, resolve(REPO, ".agents/skills/ask/references/agent-rules.md"));
  assert.ok(existsSync(target));
  const procedure = sectionByAnchor(readFileSync(target, "utf8"), link[2]);
  assert.ok(procedure, `the anchor #${link[2]} resolves to a heading`);

  // Reset time, affected step and continue-work, all in that one procedure.
  assert.match(procedure, /say what's blocked and when it resets \(`gh api rate_limit` shows it/);
  assert.match(procedure, /keep doing everything that doesn't need that service, and pick the blocked work back up after the reset/);

  // Single and outside the root rules: rule 11 links the same anchor and holds no copy of the procedure.
  const rule11 = read("AGENTS.md").split("\n").find((line) => line.startsWith("11. "));
  assert.ok(rule11.includes(`(.agents/skills/ask/references/agent-rules.md#${link[2]})`));
  assert.doesNotMatch(rule11, /keep doing everything|gh api rate_limit/);
  assert.doesNotMatch(bullet, /keep doing everything that doesn't need that service/);
});
