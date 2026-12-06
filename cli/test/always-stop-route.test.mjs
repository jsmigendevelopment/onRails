// #1417 (decision 1417-1): the three asks the owner kept always-stop on #1335 pass the "no approvals on Full" scan by a
// named always-stop route, not by ALLOWED entries. The route takes only those three, and only while their line cites
// the always-stop list and the owner's decision, so no other ask passes by copying the citation.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ALLOWED, ALWAYS_STOP, mdFiles, read, scan, scanText } from "./approval-scan.mjs";

const CITE = "This asks at every level, Full included, as an always-stop item, like those on the always-stop list in `AGENTS.md`, by the owner's decision on #1335.";
const [README, SENTRY, CLOUDFLARE] = ALWAYS_STOP.map(([file]) => file);
const found = (file, line) => scanText(file, line).found;

test("AC-1417-1: WHEN the approval scan runs THEN the three always-stop asks from #1335 pass by the always-stop route, and no ALLOWED entry names them", () => {
  assert.deepEqual(ALWAYS_STOP.map(([file]) => file).sort(), [SENTRY, README, CLOUDFLARE].sort());
  for (const [file, words] of ALWAYS_STOP) {
    assert.ok(!ALLOWED.some(([f, w]) => f === file && (w.includes(words) || words.includes(w))), `${file}: no ALLOWED entry for "${words}"`);
  }
  const { found: all, used } = scan(["AGENTS.md", "README.md", ...mdFiles(".agents/skills"), ...mdFiles("guide"), ...mdFiles("stacks")]);
  assert.deepEqual(all, []);
  for (const entry of ALWAYS_STOP) assert.ok(used.has(entry), `${entry[0]}: "${entry[1]}" passes by the route and still needs it`);
});

test("AC-1417-1: WHEN another unconditional ask copies the same citation THEN it still fails the scan", () => {
  // The real line passes; the checks below change one thing each.
  assert.deepEqual(found(CLOUDFLARE, `Ask before you edit a file outside the repo. ${CITE}`), []);
  // Another ask, in another file or in one of the three files.
  assert.equal(found("guide/other.md", `Ask before you edit a file outside the repo. ${CITE}`).length, 1);
  assert.equal(found(README, `Ask before deleting a branch. ${CITE}`).length, 1);
  assert.equal(found(CLOUDFLARE, `**Ask before installing any agent tool** (a skill). ${CITE}`).length, 1);
  // Another ask in each file that starts as its entry's words do, so widening any entry's words turns this red.
  assert.equal(found(SENTRY, `Then ask before deleting the DSN. ${CITE}`).length, 1);
  assert.equal(found(CLOUDFLARE, `Ask before you delete production. ${CITE}`).length, 1);
  assert.equal(found(README, `**Ask before installing anything else**. ${CITE}`).length, 1);
  // A second ask on the same line, before or after the citation.
  assert.equal(found(CLOUDFLARE, `Ask before you edit a file outside the repo. Ask before deleting a branch. ${CITE}`).length, 1);
  assert.equal(found(SENTRY, `Kit rules on top: ask before installing the CLI. ${CITE} Ask before deleting a branch.`).length, 1);
  // The phrase without the whole citation.
  const cut = (from, to) => found(CLOUDFLARE, `Ask before you edit a file outside the repo. ${CITE.replace(from, to)}`).length;
  assert.equal(cut("the always-stop list in `AGENTS.md`", "the list"), 1, "no always-stop list");
  assert.equal(cut("by the owner's decision on #1335", "by decision"), 1, "no owner's decision");
  assert.equal(cut("#1335", "#1336"), 1, "another issue");
  assert.equal(cut("#1335", "#13350"), 1, "a longer number");
});

test("AC-1417-2: WHEN each of the three skill lines is read THEN it says it asks at every level, Full included, and cites the always-stop list and #1335", () => {
  for (const [file, words] of ALWAYS_STOP) {
    const lines = read(file).split("\n").filter((line) => line.includes(words));
    assert.equal(lines.length, 1, `${file}: one line holds "${words}"`);
    assert.match(lines[0], /\bat every level, Full included\b/, file);
    assert.ok(lines[0].includes("the always-stop list in `AGENTS.md`"), `${file}: cites the always-stop list`);
    assert.match(lines[0], /\bthe owner's decision on #1335\b/, file);
    for (const copy of [`.claude/${file.slice(".agents/".length)}`, `plugin/cli/kit/files/core/${file}`, `plugin/cli/kit/files/core/.claude/${file.slice(".agents/".length)}`]) {
      assert.equal(read(copy), read(file), `${copy} matches ${file}`);
    }
  }
});
