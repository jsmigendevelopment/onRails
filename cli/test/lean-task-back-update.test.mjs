import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { plan } from "../../.agents/skills/update/scripts/latest.mjs";

// #3069 slice 1: /back finds an update already open. The agent reads back step 3, which sends a newer release or an
// open update to references/update.md. Its plan reports `wait`, and the agent must tell an open update (a `pr` or
// `issue` field) from unresolved authorship (neither), and open no second update. A shorter reference must not lose
// the saved lists, the plan command, exit 2, any action route, the return to step 3 or the completion condition.
const SOURCE = ".agents/skills/back/references/update.md";
const COPY = ".claude/skills/back/references/update.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole reference on 42d8d9313 and on aimain 751e1eff, the base of this slice.
const BEFORE_BYTES = 1406;

const text = read(SOURCE);
const entry = read(".agents/skills/back/SKILL.md");
const route = (action) => {
  const l = text.split("\n").find((x) => x.startsWith(`   - \`${action}\`: `));
  assert.ok(l, `update.md has a \`${action}\` route`);
  return l;
};
const step = (n) => {
  const l = text.split("\n").find((x) => x.startsWith(`${n}. `));
  assert.ok(l, `update.md has step ${n}`);
  return l;
};
const base = { latest: "0.9.1", kit: "0.9.0", level: "full" };

test("AC-1913181-1: WHEN the plan reports wait THEN the lookup tells an open update from unresolved authorship, with no duplicate", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // The caller: back step 3 loads this reference for a newer release or an update already open.
  assert.match(entry, /an update is already open\*\* \(a pull request or an issue "Update onRails to <version>"\)\? Load `references\/update\.md` now and follow it: the plan and its `pr`, `wait`, `suggest` and `none` routes\./);
  assert.match(entry, /^\| `references\/update\.md` \| Step 3's version line names a newer release, or an update is already open\. \|$/m);
  // The route: wait opens nothing, and the fields tell an open update from unresolved authorship.
  const wait = route("wait");
  assert.match(wait, /open no update, never a second\./);
  assert.match(wait, /A `pr` or `issue` field names the open update; neither means the owner is unresolved and cached PR authorship unverified\./);
  // The plan gives exactly those fields: an open PR or issue is named, unresolved authorship names nothing.
  // latest.mjs's UPDATE_BRANCH is what the plan matches; the code wins over the reference's branch wording.
  const pr = plan({ ...base, prs: [{ head: { ref: "chore/12-update-onrails" } }] });
  assert.equal(pr.action, "wait");
  assert.equal(pr.pr, "chore/12-update-onrails");
  const issue = plan({ ...base, issues: [{ number: 12, title: "Update onRails to 0.9.1" }] });
  assert.deepEqual([issue.action, issue.issue, "pr" in issue], ["wait", 12, false]);
  const unresolved = plan({ ...base, unresolved: true });
  assert.deepEqual([unresolved.action, "pr" in unresolved, "issue" in unresolved], ["wait", false, false]);
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `update.md is under ${BEFORE_BYTES} B`);
});

test("AC-1913181-1: WHEN the reference is trimmed THEN both saved lists, the plan command and exit 2 stay", () => {
  const one = step(1);
  assert.ok(one.includes('`gh api "repos/<owner>/<repo>/pulls?state=open&per_page=100" --paginate --slurp > <cache>/<project>-update-prs.json`'));
  assert.ok(one.includes("`issues?state=open&per_page=100` likewise into `<cache>/<project>-update-issues.json`"));
  const two = step(2);
  assert.ok(two.includes("`node .agents/skills/update/scripts/latest.mjs plan --prs <cache>/<project>-update-prs.json --issues <cache>/<project>-update-issues.json`"));
  assert.match(two, /Exit 2, a list can't be read: open nothing\./);
  assert.match(step(3), /^3\. \*\*Follow its `action`:\*\*$/);
});

test("AC-1913181-1: WHEN no update is open THEN the alternate routes, the return to step 3 and the completion condition survive, in order", () => {
  const want = [
    /^   - `pr`: \*\*on Full,\*\* file the issue "Update onRails to <version>" and start one builder on it, branch `feat\/<n>-update-onrails`, with the `update` skill's "On Full, as a pull request" steps\. Say so in the report\.$/m,
    /^   - `wait`: /m,
    /^   - `suggest`: only the line\. A major \(`fyi` true\) also goes out as an ℹ️ FYI through `ask`\. Below Full, or with `\[updates\] on_full = "suggest"`, the person runs `\/update` when they choose\.$/m,
    /^   - `none`: nothing is behind\.$/m,
    /^\*\*Done when\*\* `plan` gave an action and the report says what it did, or `plan` exited 2 and nothing was opened\.$/m,
  ];
  let at = -1;
  for (const re of want) {
    const m = text.match(re);
    assert.ok(m, `update.md keeps ${re}`);
    assert.ok(m.index > at, `update.md keeps ${re} in order`);
    at = m.index;
  }
  assert.match(text, /The line stays second in the report; then return to step 3\./);
  // The plan's other answers still match the routes the reference keeps.
  assert.equal(plan(base).action, "pr");
  assert.deepEqual([plan({ ...base, latest: "1.0.0" }).action, plan({ ...base, latest: "1.0.0" }).fyi], ["suggest", true]);
  assert.equal(plan({ ...base, level: "recommended" }).action, "suggest");
  assert.equal(plan({ ...base, onFull: "suggest" }).action, "suggest");
  assert.equal(plan({ ...base, latest: "0.9.0" }).action, "none");
});
