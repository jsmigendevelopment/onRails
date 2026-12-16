#!/usr/bin/env node
// A hold posted on the coordination issue can't be skipped by a merge (#1892). missing-records.mjs --after-gate runs it.
//   node merge-hold.mjs <pr> --repo <owner>/<name> [--coordination <n>]
// The coordination issue is --coordination, else `[lanes] coordination_issue` in docs/profile.toml here. Neither: no
// hold is read, as the wait check does. Over REST only, it reads the coordination issue's comments posted since the
// pull request opened. Holds lean wide, lifts are strict (#1899's reviews found lifts about other pull requests ending
// this one's hold, and hold shapes that were missed):
// - A trusted comment holds the pull request when a hold word is anywhere in it and its number is anywhere in it as its
//   own digits (`#40`, `PR 40`, `PR40`, `PR-40`, `PR#40`, `/pull/40`, `/pulls/40`, `/issues/40`, a bare 40), read after
//   NFKC (fullwidth digits and `＃` become ASCII) with zero-width and format characters dropped. Digits it can't read as
//   ASCII count as the number: fail-closed. A comment that holds is a hold, whatever its first line says.
// - Hold words are matched on the comment as GitHub shows it (#1904): Cyrillic and Greek look-alike letters folded to
//   Latin, every apostrophe as `'`, the emphasis marks `*`, `_` and `~` and code-span backticks dropped, each whitespace
//   run one space.
// - A hold ends only when a later trusted, unedited comment's first line is exactly `PR #<pr>: the hold is lifted (<id>).`
//   (letter case aside; the period and trailing spaces are optional), <id> a hold still standing on this pull request
//   and not edited after the lift was posted. The line is read raw, never folded, so no other number can sneak in.
//   It ends only this pull request's part of that hold.
// A hold stands until it is lifted, even when the gate's `Checks: pass` came after it: on #1886 the hold came two
// minutes before the gate's comment. Trusted is the author alone (trust.mjs's list and the repo owner, read from REST's
// `user.login`); a lift must also be unedited, the one thing REST can prove about its text. Any other author's comment
// is listed as "(not read)" and its text is never read. Fail-closed: anything it can't read is a failure.
// Exit 0: no hold. 1: a hold, or something it couldn't read. 2: a usage error.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loginOf, repoTrust, trustedAuthor } from "../../ask/scripts/github-records.mjs";
import { commandFor } from "./command-for.mjs";

const USAGE = "usage: merge-hold.mjs <pr> --repo <owner>/<name> [--coordination <n>]";
const NUMBER = /^[1-9]\d{0,9}$/;
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._][A-Za-z0-9._-]*$/;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
// Hold words, matched on holdText's form. "It doesn't hold the merge" and "never hold off merging" ask for nothing.
const NOT = "(?<!(?:n't|not|never) )";
const HOLD = new RegExp([
  `${NOT}\\bhold (?:its|the) merge\\b`,
  `${NOT}\\bhold off (?:on )?(?:its |the )?merg(?:e|ing)\\b`,
  "\\bplease hold\\b",
  "\\bdon'?t merge\\b",
  "\\bdo not merge\\b",
].join("|"), "i");
// Cyrillic and Greek letters that look like the Latin letters of the hold words, by the letter each folds to. A fixed
// table, not a confusables dependency: a hold only needs its own few words read.
const LOOKALIKE = new Map(Object.entries({
  a: [0x430, 0x3b1], A: [0x410, 0x391], d: [0x501], e: [0x435], E: [0x415, 0x395], h: [0x4bb], H: [0x41d, 0x397],
  i: [0x456, 0x3b9], I: [0x406, 0x399], l: [0x4cf, 0x4c0], M: [0x41c, 0x39c], N: [0x39d], o: [0x43e, 0x3bf],
  O: [0x41e, 0x39f], p: [0x440, 0x3c1], P: [0x420, 0x3a1], s: [0x455], S: [0x405], T: [0x422, 0x3a4],
  // Apostrophes NFKC leaves as they are: right and left single quotes, modifier letters prime, apostrophe and turned
  // comma, and the prime. NFKC already makes the fullwidth one ASCII.
  "'": [0x2019, 0x2018, 0x2bc, 0x2b9, 0x2bb, 0x2032],
}).flatMap(([latin, codes]) => codes.map((code) => [String.fromCodePoint(code), latin])));
// Words that say a hold ends: a first line with them that isn't the lift form gets a note, so a person sees why.
const ENDS = /\bhold ends\b|\bhold (?:is )?lifted\b/i;
// The one first line that lifts: `PR #<pr>: the hold is lifted (<hold comment id>).` ASCII digits only.
const LIFT = /^PR #([0-9]+): the hold is lifted \(([0-9]+)\)\.?[ \t]*$/i;
// A decimal digit outside 0-9 that NFKC leaves as it is (Arabic-Indic, Devanagari...): its number can't be read here.
const OTHER_DIGIT = /(?![0-9])\p{Nd}/u;

/** A comment as the hold rule reads it: NFKC (fullwidth to ASCII), without zero-width, format or ignorable characters. */
const readable = (body) => body.normalize("NFKC").replace(/[\p{Cf}\p{DI}]/gu, "");
/**
 * A comment as hold words are matched on it: `readable`, look-alikes and apostrophes folded, no emphasis marks or code
 * span backticks (so "do `not` merge" and "don`t merge" read as GitHub shows them), each whitespace run one space.
 */
const holdText = (body) => readable(body)
  .replace(/[^\x20-\x7e]/gu, (c) => LOOKALIKE.get(c) ?? c)
  .replace(/[*_~`]/g, "")
  .replace(/[\s\p{Cc}]+/gu, " ");
/** Whether `text` names `pr` in any form: its number as its own digits, or digits that can't be read. */
const mentions = (text, pr) => new RegExp(`(?<![0-9])${pr}(?![0-9])`).test(text) || OTHER_DIGIT.test(text);
/** The exact first line that ends hold `id` on `pr`. */
const liftLine = (pr, id) => `PR #${pr}: the hold is lifted (${id}).`;

/** The arguments, or null for an unknown, repeated or missing flag, or a value of the wrong shape. */
function parse([pr, ...rest]) {
  const opts = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!["--repo", "--coordination"].includes(rest[i]) || rest[i] in opts || i + 1 >= rest.length) return null;
    opts[rest[i]] = rest[i + 1];
  }
  const issue = opts["--coordination"];
  if (!NUMBER.test(pr ?? "") || !REPO.test(opts["--repo"] ?? "")) return null;
  if (issue !== undefined && !NUMBER.test(issue)) return null;
  return { pr, repo: opts["--repo"], issue };
}

/** `[lanes] coordination_issue` from docs/profile.toml in this folder, or null when it isn't set. Throws when unreadable. */
function profileIssue() {
  let text;
  try {
    text = readFileSync(join(process.cwd(), "docs", "profile.toml"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error(`can't read docs/profile.toml (${error.code ?? error.message})`);
  }
  const lanes = text.split(/^\[lanes\][ \t]*(?:#.*)?$/m)[1]?.split(/^\[/m)[0] ?? "";
  const line = lanes.split(/\r?\n/).find((l) => /^\s*coordination_issue\s*=/.test(l));
  if (line === undefined) return null;
  const value = /^\s*coordination_issue\s*=\s*([1-9]\d{0,9})\s*(?:#.*)?$/.exec(line)?.[1];
  if (!value) throw new Error("docs/profile.toml sets [lanes] coordination_issue in a form this can't read: write it as coordination_issue = <n>");
  return value;
}

/** `gh api` by gh's full path on PATH, never one in the checkout. Its output; throws with gh's own message. */
function gh(...args) {
  const how = commandFor("gh", ["api", ...args]);
  if (how.why) throw new Error(how.why);
  try {
    return execFileSync(how.file, how.args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: how.env, windowsVerbatimArguments: how.verbatim, maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    throw new Error(String(error.stderr || error.message).trim().split("\n").at(-1));
  }
}

/** Every comment on issue `n` updated since `since` (all, without it), oldest first. */
function comments(repo, n, since) {
  const list = JSON.parse(gh("--paginate", "--slurp", `repos/${repo}/issues/${n}/comments?per_page=100${since ? `&since=${since}` : ""}`)).flat();
  if (!list.every((c) => c && typeof c === "object" && Number.isSafeInteger(c.id))) throw new Error("GitHub gave a comment list this can't read");
  return list.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id);
}

/**
 * What `first`, a trusted comment's raw first line, does to `pr`'s `standing` holds: `{ hold }` it ends, `{ why }` it
 * ends none, or null when it says nothing about a hold ending. Read raw, so only the ASCII form counts.
 */
function liftOf(first, pr, standing) {
  const form = LIFT.exec(first);
  if (!form) return ENDS.test(first) ? { why: `its first line isn't exactly "${liftLine(pr, "<id>")}"` } : null;
  if (form[1] !== pr) return { why: `its first line lifts #${form[1]}, not #${pr}`, cites: form[2] };
  const hold = standing.find((h) => String(h.id) === form[2]);
  return hold ? { hold } : { why: `${form[2]} isn't a hold still standing on #${pr}` };
}

/** The holds still standing among `list`, and the lines that say what each comment did. */
function holds(list, { pr }, trust, after) {
  const lines = [];
  let standing = [];
  for (const c of list) {
    // `since` matches edits too. A time that can't be read counts as after: fail-closed.
    if (Date.parse(c.created_at) < after) continue;
    if (!trustedAuthor(c, trust)) {
      lines.push(`- comment ${c.id}: outside comment from ${loginOf(c)} (not read)`);
      continue;
    }
    const body = String(c.body ?? "");
    const first = body.split(/\r?\n/)[0];
    const text = readable(body);
    const lift = liftOf(first, pr, standing);
    const who = `comment ${c.id} from ${loginOf(c)}`;
    if (HOLD.test(holdText(body)) && mentions(text, pr)) {
      standing.push(c);
      lines.push(`HOLD: ${who}: ${first}`);
      if (lift) lines.push(`- ${who} says a hold ends, but it also holds #${pr}: it counts as a hold.`);
    } else if (lift?.hold && c.updated_at !== c.created_at) {
      lines.push(`- ${who} would end the hold in comment ${lift.hold.id} on #${pr}, but it was edited, and REST can't show who edited it: not counted. Post the lift again.`);
    } else if (lift?.hold && !(Date.parse(lift.hold.updated_at) <= Date.parse(c.created_at))) {
      // The hold as it reads now is newer than the lift, so no lift has read it. A time it can't read counts as newer.
      lines.push(`- ${who} would end the hold in comment ${lift.hold.id} on #${pr}, but that hold was edited after it (updated_at ${lift.hold.updated_at ?? "missing"}): not counted. Post the lift again.`);
    } else if (lift?.hold) {
      standing = standing.filter((h) => h !== lift.hold);
      lines.push(`lifted: ${who} ends the hold in comment ${lift.hold.id} on #${pr}.`);
    } else if (lift && (mentions(text, pr) || standing.some((h) => String(h.id) === lift.cites))) {
      lines.push(`- ${who} says a hold ends, but ${lift.why}: not counted for #${pr}.`);
    }
  }
  return { standing, lines };
}

/** The run's exit code; prints what it read and found. */
function main(argv) {
  const opts = parse(argv);
  if (!opts) {
    process.stderr.write(`merge-hold: ${USAGE}\n`);
    return 2;
  }
  let issue;
  try {
    issue = opts.issue ?? profileIssue();
  } catch (error) {
    process.stdout.write(`merge-hold: ${error.message}, so a hold on #${opts.pr} can't be ruled out.\n`);
    return 1;
  }
  if (!issue) {
    process.stdout.write("merge-hold: no coordination issue is set ([lanes] coordination_issue in docs/profile.toml, or --coordination <n>), so no hold was read.\n");
    return 0;
  }
  let trust;
  let opened;
  try {
    trust = repoTrust(opts.repo, gh);
    opened = JSON.parse(gh(`repos/${opts.repo}/pulls/${opts.pr}`)).created_at;
  } catch (error) {
    process.stdout.write(`merge-hold: couldn't read pull request #${opts.pr} or ${opts.repo}'s owner, so a hold can't be ruled out: ${error.message}\n`);
    return 1;
  }
  const since = ISO.test(opened ?? "") ? opened : undefined;
  let list;
  try {
    list = comments(opts.repo, issue, since);
  } catch (error) {
    process.stdout.write(`merge-hold: couldn't read the comments on coordination issue #${issue}, so a hold on #${opts.pr} can't be ruled out: ${error.message}\n`);
    return 1;
  }
  const { standing, lines } = holds(list, opts, trust, since ? Date.parse(since) : -Infinity);
  const from = since ? `since #${opts.pr} opened (${since})` : `all of them: #${opts.pr}'s opening time can't be read`;
  const end = standing.length
    ? [`#${opts.pr} is held by ${standing.map((c) => `comment ${c.id}`).join(", ")}. Don't merge until each hold is lifted.`,
      ...standing.map((c) => `To end the hold in comment ${c.id}, a trusted login posts a new comment on #${issue} whose first line is exactly: ${liftLine(opts.pr, c.id)}`)]
    : [`No hold on #${opts.pr}'s merge.`];
  process.stdout.write(`${[`merge-hold: comments on coordination issue #${issue}, ${from}.`, ...lines, ...end].join("\n")}\n`);
  return standing.length ? 1 : 0;
}

process.exitCode = main(process.argv.slice(2));
