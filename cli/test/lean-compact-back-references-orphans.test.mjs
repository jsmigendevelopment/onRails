// #3251 slice 1 (M1): read just the handoff needed for a stale claim, with fewer bytes.
//
// Route (current instructions): back's step 3 runs the orphan sweep (`orphans.mjs --github <C>/issues.json --github
// <C>/prs.json`) on every return. "It prints an overdue handoff, a stale claim or an `unknown` claim? Load
// `references/orphans.md` now". The reference says what each printed row means and where it is reported. Its intro no
// longer repeats the three kinds of row (step 3's trigger and items 2 to 4 name them) or "as step 3 says", and item 1
// no longer restates "Both lists step 1 saved" in a separate sentence. Every rule, the stable heading, the launch-ledger
// follow-up, the stale/unknown distinction and the return to step 3 stay.
//
// Task cost = back/SKILL.md (unchanged) + orphans.md. Only orphans.md changes, so the task saves exactly its cut.
// Neither file loads at startup, so startup bytes are unchanged (`node scripts/lean/context-size.mjs --json` measures
// that independently).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const ORPHANS = "back/references/orphans.md";
const ENTRY = "back/SKILL.md";
const SWEEP = join(REPO, ".agents/skills/coordinate/scripts/orphans.mjs");
// orphans.md's UTF-8 bytes on aimain before this slice (67b8c637), the same in both trees.
const BYTES_BEFORE = 1347;
const NOW = "2026-11-27T12:00:00Z";

// What the reference must keep inline for a returning agent to act on a printed row with no other file.
const INLINE = [
  "# /back: what the orphan sweep found",
  "Load this from `back` step 3 only when `orphans.mjs` prints a row.",
  "The sweep and the launch ledger after it still run on every `/back`",
  "then go back to step 3.",
  "`<C>/issues.json`, with each issue's `comments`, and `<C>/prs.json`",
  "counting only issues and comments from the owner or an approved account.",
  "**An overdue handoff** (``no `Got it ·` receipt``)",
  "(a `Handoff ·` comment, labelled `handoff` or not, an issue labelled `handoff` or whose body starts with `Handoff ·`, or a `Claimed by` comment)",
  "with no `Got it ·` receipt once past its \"check by\" time (2 hours after the record when it names none)",
  "Report it only once step 3's trust check on the cached issue JSON finds no verified `Got it ·` receipt.",
  "Both sides of a handoff are in `../../ask/references/handoffs.md`.",
  "**A stale claim:** over 2 hours old, with no new commits and no open pull request.",
  "**An `unknown` claim:** the sweep can't find its branch.",
  "never call it stale.",
  "Stale means the branch is there and quiet; `unknown` means nobody can tell.",
  "**Report each one** under \"Waiting on you\" (step 5), even if nothing else mentions it.",
];
// The trigger in back's step 3 that selects the reference only when the sweep prints a row.
const TRIGGER = "**It prints an overdue handoff, a stale claim or an `unknown` claim?** Load `references/orphans.md` now";

/** UTF-8 bytes of a kit file, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");
const missing = (text) => INLINE.filter((line) => !text.includes(line));

/** The numbered item of the reference that a printed row's text selects, by the item's bold label. */
function itemFor(text, row) {
  const items = text.split(/\n(?=\d+\. \*\*)/).slice(1);
  const label = /stale claim/.test(row) ? "**A stale claim:**" : /not found here|isn't one this can check/.test(row) ? "**An `unknown` claim:**" : /no `Got it ·` receipt/.test(row) ? "**An overdue handoff**" : null;
  assert.ok(label, `the row is one the reference covers: ${row}`);
  const item = items.find((i) => i.includes(label));
  assert.ok(item, `the reference has an item for ${label}`);
  return item;
}

// A realistic return: #7's builder claimed feat/7-work at 08:00 and its last commit was 09:00, no pull request; #14's
// builder claimed feat/14-gone at 06:00 and that branch is on no ref here. The nearby alternative is the same sweep with
// #14's branch fetched and quiet: it is then stale, so the two kinds stay distinct and each gets its own item.
const comment = (createdAt, body) => ({ author: { login: "me" }, authorAssociation: "MEMBER", createdAt, body, editor: null, lastEditedAt: null });
const claimed = (n, branch, at) => ({
  number: n, title: `Issue ${n}`, url: `https://github.com/acme/app/issues/${n}`, labels: [{ name: "status:in-progress" }], updatedAt: NOW, body: "", editor: null, lastEditedAt: null,
  comments: [comment(at, `Claimed by builder-${n} at ${at.slice(0, 16).replace("T", " ")} UTC · branch ${branch}`), comment(at.replace(/:00:00Z$/, ":05:00Z"), "Got it · builder · My reading: build the issue as written.")],
});
const ISSUES = [claimed(7, "feat/7-work", "2026-11-27T08:00:00Z"), claimed(14, "feat/14-gone", "2026-11-27T06:00:00Z")];

/** A clone with the claimed branches that exist here, and the sweep's two lists, as back's step 1 saves them. */
function project(branches) {
  const dir = tmp("onrails-lean-back-orphans-");
  const git = (args, date) => execFileSync("git", ["-C", dir, ...args], { env: safeEnv({ GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }) });
  const commit = (msg, at) => git(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", msg], at);
  git(["init", "-q", "-b", "main"]);
  git(["remote", "add", "origin", "https://github.com/acme/app"]);
  commit("start", "2026-11-27T05:00:00Z");
  for (const [branch, at] of branches) {
    git(["checkout", "-q", "-b", branch, "main"]);
    commit(branch, at);
  }
  git(["checkout", "-q", "main"]);
  writeFileSync(join(dir, "issues.json"), JSON.stringify(ISSUES));
  writeFileSync(join(dir, "prs.json"), "[]");
  return dir;
}

/** Run the sweep the way back's step 3 does, on step 1's two lists. */
function sweep(dir) {
  const env = safeEnv({ HOME: dir, USERPROFILE: dir, CLAUDE_PROJECT_DIR: "", ONRAILS_NOW: NOW, ONRAILS_TRUSTED_ACCOUNTS: "me", TZ: "UTC" });
  const r = spawnSync(process.execPath, [SWEEP, "--github", "issues.json", "--github", "prs.json"], { cwd: dir, encoding: "utf8", env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout.trim().split("\n");
}

test("AC-12-1: both host copies are identical, keep every rule, and back's step 3 still loads them only for a printed row", () => {
  const [a, b] = TREES.map((tree) => read(tree, ORPHANS));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    assert.deepEqual(missing(read(tree, ORPHANS)), [], `${tree}: nothing required is missing`);
    assert.ok(read(tree, ENTRY).includes(TRIGGER), `${tree}: back's step 3 still loads the reference for a printed row`);
  }
});

test("AC-12-1: the printed-row task reads fewer bytes than before; the saving is exactly the reference's cut", () => {
  for (const tree of TREES) {
    const after = bytes(tree, ORPHANS);
    assert.ok(after < BYTES_BEFORE, `${tree}: orphans.md ${after} B < ${BYTES_BEFORE} B`);
    const before = bytes(tree, ENTRY) + BYTES_BEFORE;
    const task = bytes(tree, ENTRY) + after;
    assert.equal(before - task, BYTES_BEFORE - after, `${tree}: back/SKILL.md is unchanged, so the task saves only the cut`);
  }
});

test("AC-12-1: WHEN the sweep reports an unknown claim THEN it reads its own item, distinct from stale, and the ledger follow-up stays visible", () => {
  const text = read(TREES[0], ORPHANS);
  // The realistic return: #7 is stale, #14's branch is on no ref here, so it is unknown.
  const rows = sweep(project([["feat/7-work", "2026-11-27T09:00:00Z"]]));
  assert.equal(rows.length, 2, rows.join("\n"));
  const [stale, unknown] = rows;
  assert.match(stale, /^#7 · stale claim · branch feat\/7-work/);
  assert.match(unknown, /^#14 · claim · branch feat\/14-gone not found here/);
  assert.doesNotMatch(unknown, /stale/, "the sweep never calls the unknown claim stale");
  const unknownItem = itemFor(text, unknown);
  const staleItem = itemFor(text, stale);
  assert.notEqual(unknownItem, staleItem, "unknown and stale are separate items");
  assert.match(unknownItem, /can't find its branch/);
  assert.match(unknownItem, /never call it stale/);
  assert.match(unknownItem, /`unknown` means nobody can tell/);
  assert.match(staleItem, /no new commits and no open pull request/);
  // Both are reported, and the reader goes back to step 3 for the launch ledger, which still runs.
  assert.match(text, /\*\*Report each one\*\* under "Waiting on you"/);
  assert.match(text.split("\n\n")[1], /launch ledger after it still run on every `\/back`; then go back to step 3\./);
  // The nearby alternative: #14's branch is fetched and quiet. Now it is stale, read from the stale item, not unknown.
  const fetched = sweep(project([["feat/7-work", "2026-11-27T09:00:00Z"], ["feat/14-gone", "2026-11-27T07:00:00Z"]]));
  assert.match(fetched[1], /^#14 · stale claim · branch feat\/14-gone/);
  assert.equal(itemFor(text, fetched[1]), staleItem, "once the branch is there and quiet, the same claim reads the stale item");
});

test("AC-12-1 catches: a shorter reference that drops the ledger follow-up, a choice, the distinction or the return, or differing host copies", () => {
  const text = read(TREES[0], ORPHANS);
  const cuts = [
    ["a dropped ledger follow-up", text.replace(" The sweep and the launch ledger after it still run on every `/back`;", "")],
    ["a dropped return", text.replace("; then go back to step 3.", ".")],
    ["a dropped trust filter", text.replace(", counting only issues and comments from the owner or an approved account", "")],
    ["a dropped record kind", text.replace(", or a `Claimed by` comment", "")],
    ["a dropped check-by default", text.replace(" (2 hours after the record when it names none)", "")],
    ["a dropped trust check", text.replace(" Report it only once step 3's trust check on the cached issue JSON finds no verified `Got it ·` receipt.", "")],
    ["a dropped open-PR condition", text.replace(" and no open pull request", "")],
    ["a merged unknown item", text.replace(/\n4\. [^\n]+/, "")],
    ["a dropped distinction", text.replace(" Say so; never call it stale.", "")],
    ["a dropped report", text.replace(/\n5\. [^\n]+/, "")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(Buffer.byteLength(cut) < Buffer.byteLength(text), `${name} is shorter`);
    assert.notDeepEqual(missing(cut), [], `${name} is caught`);
  }
  assert.throws(() => itemFor(cuts[7][1], "#14 · claim · branch feat/14-gone not found here · fetch, then run again"), "a dropped unknown item leaves the row unread");
  const drifted = text.replace("nobody can tell", "it is probably stale");
  assert.notEqual(drifted, read(TREES[1], ORPHANS), "a differing host copy is caught by the identity check");
  assert.notDeepEqual(missing(drifted), [], "and the drifted rule is caught on its own");
});
