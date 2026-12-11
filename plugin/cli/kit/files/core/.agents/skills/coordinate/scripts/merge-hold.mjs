#!/usr/bin/env node
// A hold posted on the coordination issue can't be skipped by a merge (#1892). missing-records.mjs --after-gate runs it.
//   node merge-hold.mjs <pr> --repo <owner>/<name> [--coordination <n>]
// The coordination issue is --coordination, else `[lanes] coordination_issue` in docs/profile.toml here. Neither: no
// hold is read, as the wait check does. Over REST only, it reads the coordination issue's comments posted since the
// pull request opened. A trusted comment that names the pull request (`#<pr>`) with a hold word holds it, until a later
// trusted one whose first line ends the hold, with no hold word there, and either cites the hold's comment id or names
// #<pr> and no other number: a lift is only for the pull request it is about. A hold stands until it is lifted,
// even when the gate's `Checks: pass` came after it: on #1886 the hold came two minutes before the gate's comment.
// Trusted is the author alone (trust.mjs's list and the repo owner, read from REST's `user.login`); a lift must also be
// unedited, the one thing REST can prove about its text. Any other author's comment is listed as "(not read)" and its
// text is never read. Fail-closed: anything it can't read is a failure.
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
// "It doesn't hold the merge" asks for nothing.
const HOLD = /(?<!(?:n['’]t|not|never) )\bhold (?:its|the) merge\b|\bplease hold\b|\bdon['’]t merge\b|\bdo not merge\b/i;
const LIFT = /\bhold ends\b|\bthe hold is lifted\b/i;
// A number a line names as a pull request or issue: `#41`, `PR 41`, `pull request 41`, `/pull/41`.
const REF = /#(\d+)|\b(?:PRs?|pull requests?)\s+#?(\d+)|\/pull\/(\d+)/gi;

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
 * The holds of `standing` that `first`, a trusted comment's first line, ends (`ends`, null when it is no lift): those it
 * cites by comment id, else all of them when it names #<pr> and no other number. `others`: the other numbers it names.
 */
function liftOf(first, pr, standing, names) {
  // A lift is the first line's own ask; one further down may be a condition ("if it approves, the hold ends").
  if (!LIFT.test(first) || HOLD.test(first)) return { ends: null, others: [] };
  const others = [...new Set([...first.matchAll(REF)].map((m) => m[1] ?? m[2] ?? m[3]))].filter((n) => Number(n) !== Number(pr));
  const cited = standing.filter((h) => new RegExp(`(?<!\\d)${h.id}(?!\\d)`).test(first));
  if (cited.length) return { ends: cited, cited: true, others };
  // A desk line names several pull requests ("merged PR #41 ... Next: PR #40"): it doesn't say whose hold ends.
  return { ends: names.test(first) && !others.length ? standing : null, others };
}

/** The holds still standing among `list`, and the lines that say what each comment did. */
function holds(list, { pr }, trust, after) {
  const names = new RegExp(`(?<!\\w)#${pr}(?!\\d)`);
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
    const lift = liftOf(first, pr, standing, names);
    if (lift.ends && c.updated_at !== c.created_at) {
      lines.push(`- comment ${c.id} from ${loginOf(c)} would end the hold on #${pr}, but it was edited, and REST can't show who edited it: not counted. Post the lift again.`);
    } else if (lift.ends) {
      standing = standing.filter((h) => !lift.ends.includes(h));
      const which = lift.cited ? `the hold in ${lift.ends.map((h) => `comment ${h.id}`).join(", ")}` : "the hold";
      lines.push(`lifted: comment ${c.id} from ${loginOf(c)} ends ${which} on #${pr}.`);
    } else {
      if (lift.others.length && names.test(first)) {
        lines.push(`- comment ${c.id} from ${loginOf(c)} says a hold ends, but its first line also names ${lift.others.map((n) => `#${n}`).join(", ")}: not counted for #${pr}.`);
      }
      if (names.test(body) && HOLD.test(body)) {
        standing.push(c);
        lines.push(`HOLD: comment ${c.id} from ${loginOf(c)}: ${first}`);
      }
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
    ? `#${opts.pr} is held by ${standing.map((c) => `comment ${c.id}`).join(", ")}. Don't merge until a later trusted comment on #${issue} says, in its first line, "hold ends" or "the hold is lifted" with #${opts.pr} and no other number, or with the hold's comment id.`
    : `No hold on #${opts.pr}'s merge.`;
  process.stdout.write(`${[`merge-hold: comments on coordination issue #${issue}, ${from}.`, ...lines, end].join("\n")}\n`);
  return standing.length ? 1 : 0;
}

process.exitCode = main(process.argv.slice(2));
