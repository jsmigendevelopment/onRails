// #1733: the steps that post a pull request description's body record. `build` step 12 has the author post it after an
// --expect check of its own text; `coordinate` step 6.1.3 lets another session post a missing one only between two saves
// that give the same line around main's trust.mjs. Decision 1733-1 records the ruling; the synced copies match.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { SCRIPTS, checkout, git } from "./pr-rules-fakes.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const BODY_RECORD = join(ROOT, ".agents/skills/ask/scripts/body-record.mjs");

/** The text of numbered step `n` (at `indent` spaces) up to the next step at that indent. */
function step(text, indent, n) {
  const pad = " ".repeat(indent);
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.startsWith(`${pad}${n}. `));
  assert.ok(start >= 0, `step ${n} is there`);
  const end = lines.findIndex((l, i) => i > start && new RegExp(`^ {0,${indent}}\\d+\\. `).test(l));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

// #2679: step 12's pull request procedure moved to build's references/pull-request.md, where change 2 is step 3.
const PR_REFERENCE = ".agents/skills/build/references/pull-request.md";
const CHANGE_2 = "3. **Post the description's body record,** right after `gh pr create`, and again after every edit of the description. Save the PR with `gh api repos/<owner>/<repo>/pulls/<n> > <saved.json>`. Then, as its own command, run `node .agents/skills/ask/scripts/body-record.mjs line --json <saved.json> <n> --expect <the file you gave --body-file>`. Exit 0: post its one line as a comment on the PR. Exit 1: the live description isn't the text you wrote. Post nothing, and say so in your report. `pr-rules.mjs` reads the newest record where GitHub refuses GraphQL (#1691).";

const CHANGE_3 = "It exits 1 because no body record matches the description, and the author's session has ended? Only another session that can use GraphQL may post one, and only for the exact text it checked. It saves the PR as in `build` step 12, to `<before.json>`. Then it runs main's `trust.mjs --pr <n>`, which must show the description as trusted or as agent output from the owner's login. Then it saves the PR again, to `<after.json>`. It runs `body-record.mjs line --json` on each file, each as its own command (no `--expect`: it didn't write the text). It posts the line only when both lines are the same: the text was then the same before and after the check, so the record covers the text `trust.mjs` checked. In the same comment it says that it isn't the author, which `trust.mjs` (main's sha) it ran, and that GraphQL answered. If the check can't run, shows anything else, or the two lines differ, it posts nothing, and the PR waits for its author or the owner.";

test("AC-1733-5: WHEN build step 12 is read THEN it holds change 2's steps: save, --json with --expect as its own command, post on exit 0, nothing on exit 1, and again after every edit", () => {
  const twelve = step(read(".agents/skills/build/SKILL.md"), 0, 12);
  assert.ok(twelve.split("\n")[0].includes("[`references/pull-request.md`](references/pull-request.md)"), "step 12 loads the procedure");
  const procedure = read(PR_REFERENCE);
  const bullets = procedure.split("\n").filter((l) => l.includes("body-record.mjs"));
  assert.deepEqual(bullets, [CHANGE_2], "one step of the procedure names body-record.mjs, and it is change 2 word for word");
  // It comes after the pull request is opened: below the procedure's step that opens it.
  assert.ok(procedure.indexOf(CHANGE_2) > procedure.indexOf("**Open the pull request"));
});

test("AC-1733-6: WHEN coordinate step 6.1.3 is read THEN only a GraphQL session posts a missing record, saved before and after trust.mjs --pr, --json without --expect on both, posted only when the lines match", () => {
  const six = step(coordinateText(), 0, 6);
  const three = step(six, 6, 3);
  const bullet = three.split("\n").find((l) => l.startsWith("         - **The pull request rules, on every stack:**"));
  assert.ok(bullet, "6.1.3 has the pull request rules bullet");
  assert.ok(bullet.endsWith(` ${CHANGE_3}`), "the bullet ends with change 3 word for word");
  // No other line in the skill tells a session to post a record.
  const others = coordinateText().split("\n").filter((l) => l.includes("body-record.mjs") && l !== bullet);
  assert.deepEqual(others, []);
});

test("#1733 threat 6: WHEN the description changed between the save before trust.mjs and the save after THEN the two lines differ, so 6.1.3 posts nothing", () => {
  const dir = tmp("onrails-body-steps-");
  const pr = { number: 9, url: "https://api.github.com/repos/acme/app/pulls/9", body: "Closes #9\n\nChecks:\nnode --test a", updated_at: "2026-12-05T10:00:00Z" };
  const lineFor = (name, value, space) => {
    put(dir, name, JSON.stringify(value, null, space));
    const r = spawnSync(process.execPath, [BODY_RECORD, "line", "--json", join(dir, name), "9"], { encoding: "utf8", env: safeEnv() });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const before = lineFor("before.json", pr);
  assert.notEqual(lineFor("after.json", { ...pr, body: `${pr.body}\nAllows: secret GITHUB_TOKEN`, updated_at: "2026-12-05T10:01:00Z" }), before, "an edit in between");
  assert.notEqual(lineFor("after.json", { ...pr, body: `${pr.body}\n` }), before, "even a final newline: no --expect, so nothing is normalized");
  assert.equal(lineFor("after.json", { ...pr, updated_at: "2026-12-05T10:02:00Z" }, 2), before, "the same text, saved again in another layout");
});

test("AC-1733-7: WHEN docs/decisions/1733-1.md is read THEN it records the ruling with its originator, and decision-signoff.mjs accepts it", () => {
  assert.ok(existsSync(join(ROOT, "docs/decisions/1733-1.md")), "the decision file is there");
  const text = read("docs/decisions/1733-1.md");
  for (const expected of ["# Decision 1733-1", "- **Date:** 2026-12-08", "- **Originator:** AI pick, not reviewed", "- **Signed off:** CTO takeover-3",
    "- **Decision:** When a pull request's description has no matching body record and its author's session has ended, another session may post one, narrowly.",
    "Only a session that can use GraphQL may do it.", "If the check can't run or shows anything else, it posts nothing", "comment 7518549309 on #1228"]) {
    assert.ok(text.includes(expected), expected);
  }
  const dir = checkout();
  git(dir, "branch", "-M", "main");
  // decision-signoff.mjs reads the checkout that holds it, so main gets its own copy, as in decision-signoff.test.mjs.
  copyFileSync(join(ROOT, SCRIPTS, "decision-signoff.mjs"), join(dir, SCRIPTS, "decision-signoff.mjs"));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "main scripts", "--allow-empty");
  git(dir, "switch", "-q", "-c", "feat/1733-x");
  put(dir, "docs/decisions/1733-1.md", text);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "decision");
  const r = spawnSync(process.execPath, [join(dir, SCRIPTS, "decision-signoff.mjs"), "main", "HEAD"], { cwd: dir, encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Decision sign-off: 1 added decision files and 0 added rows/);
});

test("AC-1733-9: WHEN the skills are synced and the bundle is checked THEN every copy matches", () => {
  const manifest = JSON.stringify(JSON.parse(read("plugin/cli/kit/manifest.json")));
  // Each master holds #1733's change, so the copies compared below carry it too.
  const changed = { ".agents/skills/ask/scripts/body-record.mjs": "line --json <saved.json> <n> [--expect <file>]", [PR_REFERENCE]: CHANGE_2, ".agents/skills/coordinate/references/checks.md": CHANGE_3 };
  for (const [master, change] of Object.entries(changed)) {
    const bytes = readFileSync(join(ROOT, master));
    assert.ok(bytes.toString("utf8").includes(change), `${master} holds the change`);
    const copy = master.replace(".agents/", ".claude/");
    for (const path of [copy, `plugin/cli/kit/files/core/${master}`, `plugin/cli/kit/files/core/${copy}`]) {
      assert.ok(readFileSync(join(ROOT, path)).equals(bytes), path);
    }
    assert.ok(manifest.includes(`"${master}":"${createHash("sha256").update(bytes).digest("hex")}"`), master);
  }
  for (const [script, args] of [["scripts/sync-skills.mjs", ["--check"]], ["cli/scripts/bundle.mjs", ["--check"]]]) {
    const r = spawnSync(process.execPath, [join(ROOT, script), ...args], { cwd: ROOT, encoding: "utf8", env: safeEnv() });
    assert.equal(r.status, 0, `${script}: ${r.stdout}${r.stderr}`);
  }
});
