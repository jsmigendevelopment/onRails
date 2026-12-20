// #3210 slice 2: the build skill checks the library before choosing an approach, in both skill trees.
// The rule is read from step 2's "A choice the issue doesn't settle" bullet. Synthetic fixtures only: no connector, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const TREES = [".agents/skills", ".claude/skills"];

/** Step 2's decision bullet: the one line that starts "A choice the issue doesn't settle". */
const decisionBullet = (skill) => skill.split("\n").find((line) => line.includes("**A choice the issue doesn't settle**")) ?? "";

/** One line per part of the library-first route the bullet is missing or has out of order. */
function libraryFirstProblems(skill) {
  const bullet = decisionBullet(skill);
  if (!bullet) return ["no decision bullet in step 2"];
  const source = bullet.indexOf("Check the library before any guess, web search or new research.");
  const web = bullet.search(/\b(web|online|internet)\b/i);
  const problems = [];
  if (source < 0) problems.push("no library check before choosing");
  else if (web < source) problems.push("web or online advice comes before the library check");
  if (!/`library_search`, then `library_read` the implementation guide and matching `research\/` folder/.test(bullet)) problems.push("no library_search and library_read of the guide and research");
  if (!/cite that folder only in the private brief or report/.test(bullet)) problems.push("no private folder citation");
  if (!/Connected or not, run the offline lookup[^`]*`node \.agents\/skills\/research\/scripts\/research-lookup\.mjs "<question>"[^`]*--role build`/.test(bullet)) problems.push("no offline route");
  if (!/Exit 2 is unavailable coverage, not a miss: say so\./.test(bullet)) problems.push("unavailable coverage is not told apart from a miss");
  if (!/No hit\? Don't pick: ask the PM/.test(bullet)) problems.push("a miss lets the builder pick without support");
  return problems;
}

test("AC-3210-2: WHEN a builder needs an implementation decision THEN both build skill copies check the library first, cite privately and keep the offline route", () => {
  const copies = TREES.map((tree) => read(`${tree}/build/SKILL.md`));
  for (const [i, skill] of copies.entries()) assert.deepEqual(libraryFirstProblems(skill), [], TREES[i]);
  assert.equal(decisionBullet(copies[1]), decisionBullet(copies[0]), "the two copies carry the same rule");
});

test("AC-3210-2: WHEN the source step is removed or web advice comes first in a synthetic fixture THEN the check names it", () => {
  const bullet = decisionBullet(read(".agents/skills/build/SKILL.md"));
  const fixture = (line) => `2. **Unclear? Ask, don't guess.**\n${line}\n3. **Branch**\n`;
  assert.deepEqual(libraryFirstProblems(fixture(bullet)), [], "the real bullet passes inside the fixture");

  const noSource = bullet
    .replace("Check the library before any guess, web search or new research. ", "")
    .replace(/Connector configured\? [^;]*; /, "");
  assert.deepEqual(libraryFirstProblems(fixture(noSource)), ["no library check before choosing", "no library_search and library_read of the guide and research"]);

  const webFirst = bullet.replace("Check the library", "Search the web for the best option. Check the library");
  assert.deepEqual(libraryFirstProblems(fixture(webFirst)), ["web or online advice comes before the library check"]);

  const offlineGone = bullet.replace(/Connected or not, run the offline lookup.*?in a cloud job\)\. /, "").replace(" Exit 2 is unavailable coverage, not a miss: say so.", "");
  assert.deepEqual(libraryFirstProblems(fixture(offlineGone)), ["no offline route", "unavailable coverage is not told apart from a miss"]);

  const unsupported = bullet.replace(/No hit\? Don't pick: ask the PM/, "No hit? Pick the option you think best and tell the PM").replace("cite that folder only in the private brief or report", "cite it in the pull request");
  assert.deepEqual(libraryFirstProblems(fixture(unsupported)), ["no private folder citation", "a miss lets the builder pick without support"]);
  assert.deepEqual(libraryFirstProblems("# no step 2 here\n"), ["no decision bullet in step 2"]);
});
