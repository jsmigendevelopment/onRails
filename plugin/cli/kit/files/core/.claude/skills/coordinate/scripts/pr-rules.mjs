#!/usr/bin/env node
// The pull request rules for a project whose stack has no `pr:rules` script (#225). `coordinate` step 6.1.3 runs it
// from your checkout of main, never from the head's clone:
//   node pr-rules.mjs <n> --repo owner/name --head <sha>
// The same rules as the TanStack pack's `pnpm pr:rules`: the description closes an issue (Closes, Fixes or
// Resolves #<n>), the branch is feat/<n>-name or fix/<n>-name for that issue, unless the pull request has the
// `no-issue` label or Dependabot opened it; and pr-size.mjs's size rule (#377): under 1,000 changed lines, unless it
// has the `size-exception` label and a `Size exception: <reason>` line. Lockfiles and test fixtures don't count, nor
// files main marks `linguist-generated` in a .gitattributes committed in the checkout that holds this script. A rename
// skips only when its old and new names both do. Every file the pull request adds, changes or renames to under
// docs/insights/ must be a record as `insights.mjs land --verify` takes it (its own recordProblem), read from GitHub
// at the head (#408). A `suspicious-code-allow` line the pull request adds or removes, or a line it changes within
// REACH lines above or below one, puts it in the risky lane (#847), and so does a change to allowed-domains.txt
// (#871), including moving that list. A changed file with no complete patch fails in every lane (#1480). A modified or
// renamed one passes when Git shows binary contents or an unchanged regular-file blob, and a rename keeps its role in
// the code scan (#953). A modified binary media file passes only with its own signature at the head, else it's risky
// (#1540). With no patch, a removed file is only risky. So is an added 0/0 file Git shows is empty or
// binary, except binary media, which passes; binary is NUL bytes or a `binary` attribute at the merge base.
// The allow token in a readable prose patch (.md, .mdx, .txt, .rst: #869) is exempt. A `Lane: risky` line sends the
// pull request to `pr-security`. exfil.mjs (#1481) fails a new secret read the closing issue doesn't allow, and every
// new read, allowed or not, is a `Lane: risky` too. Where main has changelog.d/README.md, changelog-fragments.mjs's
// rules apply (#1431): only the release bump edits CHANGELOG.md, and a change adds a fragment. A release bump must link
// the rehearsal record for the exact commit its base branch is at (rehearsal-record.mjs, #2417). In the kit's own repo,
// pr-scan.mjs runs the gate's suspicious-code scan on the head's version of each file the pull request leaves (#1867).
// A pull request that touches docs/decisions.md or docs/decisions/ runs decision-signoff.mjs on its base and head in
// this checkout (#2390): an AI pick of a CTO kind signed by a PM fails, and a head it doesn't hold is exit 2. Each
// docs/decisions/<id>.md it changes must be cited by its exact id in the description (rule 4's guard, #2482). A
// `.mjs.onrails-new` it leaves in .agents/skills/ or .claude/skills/ is an update not yet reconciled, and fails (#3964).
// The pull request comes from the API as data; none of its code runs.
// Exit 0: every rule holds. 1: a rule is broken, the head moved, or GitHub's file list stops short of the pull
// request (it lists at most 3000 files) on two reads in a row. 2: a usage or API error, or counts that don't add up
// on two reads in a row. Never a pass.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { graphqlRefused, recordHint } from "../../ask/scripts/body-record.mjs";
import { graphqlFailed, undecided } from "../../ask/scripts/trust-live.mjs";
import { MAX_FILES, changedPaths, gh, pages, prArgs } from "./agent-files.mjs";
import { FRAGMENT_README, changelogProblems, isReleaseBump } from "./changelog-fragments.mjs";
import { exfil } from "./exfil.mjs";
import { citationProblems, check as signoffCheck, touchesDecisions } from "./decision-signoff.mjs";
import { CAP, recordProblem } from "./insights-land.mjs";
import { SHA, addedEvidence, localMergeBase,readablePatch, unreadReason } from "./lane-evidence.mjs";
import { scanProblems } from "./pr-scan.mjs";
import { pullRehearsalProblems } from "./rehearsal-record.mjs";
import { generated, markBinaries, measure, sizeProblem } from "./pr-size.mjs";
import { checkoutRoot, git, trustedPullText } from "./pr-size-trust.mjs";

const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)\b/i;
/** A branch tied to an issue: feat/<n>-name or fix/<n>-name. The pre-push hook (git-hooks.mjs) uses it too. */
export const BRANCH = /^(?:feat|fix)\/(\d+)-[a-z0-9][a-z0-9-]*$/;
// Any case: a path a case-insensitive disk folds onto docs/insights/ is checked too, and recordProblem refuses it.
const INSIGHTS = /^docs\/insights\//i;
// The allow comment of the suspicious-code scan (#838). It clears its own line and the next, and a decoder beside a
// runner is read in a window of 12 lines, so an edit that close to an allow, above or below, can change what it clears.
// Any letter case: the lane check may read more as an allow than the scanner clears, never less (#871).
const ALLOW = /suspicious-code-allow/i;
const REACH = 12;
// A changelog or a doc that names the token isn't an allow (#869).
// Only these extensions count. Any other file, an unknown or no extension, or a code file under docs/, is read as code.
const PROSE = /\.(?:md|mdx|txt|rst)$/i;
// Media nothing runs, by its last extension: the only added binaries that pass with no patch (#1480).
const MEDIA = /\.(?:png|jpe?g|gif|webp|ico|bmp|woff2?|ttf|otf|pdf)$/i;
// The project's list of outbound domains (#871): a line added to it clears a domain like an allow clears a hit.
const DOMAIN_LIST = /(?:^|\/)allowed-domains\.txt$/i;

// The kit's copy of a script the person edited, as an update offers it (cli/src/kit.mjs NEW_SUFFIX), in either skill
// tree. Left in, the new callers the update installed run against the old provider (#3964). Any letter case, as above.
const UNRESOLVED_NEW = /^\.(?:agents|claude)\/skills\/.+\.mjs\.onrails-new$/i;

/** Each `.mjs.onrails-new` the pull request adds, changes or renames to in a skill tree, as "path: why". Removing one
 * is how an update is reconciled, so a removed file, or a rename away from the suffix, passes (#3964). */
export function unresolvedNewProblems(files) {
  return files
    .filter(({ filename, status }) => status !== "removed" && UNRESOLVED_NEW.test(filename ?? ""))
    .map(({ filename }) => `${filename}: an unresolved kit update. Merge it into ${filename.slice(0, -".onrails-new".length)}, keeping your edits, then delete it in this pull request (update's full-pr.md, step 4).`);
}

/** True when the file is prose now and was before a rename: nothing in it is code the scanner reads. */
const isProse = ({ filename, previous_filename: was }) => PROSE.test(filename) && (!was || PROSE.test(was));

/** Risky edits, as "file: why". */
export function allowTouches(files) {
  const touches = [];
  for (const file of files) {
    const { filename, previous_filename: was, patch, status } = file;
    const domainList = DOMAIN_LIST.test(filename) || DOMAIN_LIST.test(was ?? "");
    const lines = typeof patch === "string" ? patch.split("\n") : [];
    const renamed = status === "renamed" && was;
    if (renamed && domainList) touches.push(`${filename}: changes the path of an allowed-domains list`);
    else if (domainList && lines.some((l) => l[0] === "+" || l[0] === "-")) touches.push(`${filename}: changes the allowed-domains list`);
    if (!isProse(file)) {
      for (const hunk of hunks(lines)) {
        const allows = hunk.filter((l) => l.allow).map((l) => l.at);
        for (const l of hunk) {
          if (l.allow) {
            if (l.mark !== " ") touches.push(`${filename}: ${l.mark === "+" ? "adds" : "removes"} a suspicious-code-allow line`);
          } else if (l.mark !== " " && allows.some((at) => Math.abs(l.at - at) <= REACH + 1)) {
            touches.push(`${filename}: changes a line under a suspicious-code-allow`);
          }
        }
      }
    }
  }
  return touches;
}

/** Changes with no complete patch and no evidence that excuses them, as "file: why". `unread` ones fail the gate;
 * `risky` ones, with no patch (a removed file, an added empty one, an added binary that isn't media, a media file
 * changed to one without its signature), go to `pr-security`. */
function unreadFiles(files, { base, head }) {
  const unread = [];
  const risky = [];
  let from;
  for (const file of files) {
    const { filename, previous_filename: was, patch, status, additions, deletions } = file;
    const lines = typeof patch === "string" ? patch.split("\n") : [];
    // Only a complete patch proves how many lines changed, whatever a truncated one shows.
    if (readablePatch(lines, additions, deletions)) continue;
    const noPatch = `${filename}: changed text with no patch to read`;
    if (!patch && status === "removed") {
      risky.push(noPatch);
      continue;
    }
    // GitHub reports an added binary and an added empty file alike, as 0/0 with no patch, so local Git decides.
    if (!patch && status === "added" && additions === 0 && deletions === 0) {
      const evidence = addedEvidence(filename, { base, head });
      if (evidence !== "binary" || !MEDIA.test(filename)) (evidence ? risky : unread).push(noPatch);
      continue;
    }
    const canProve = ["modified", "changed", "renamed"].includes(status);
    if (additions !== 0 || deletions !== 0 || lines.some((line) => line.trim()) || !canProve) {
      unread.push(noPatch);
      continue;
    }
    from ??= localMergeBase(base, head);
    const crossesProse = status === "renamed" && was && PROSE.test(filename) !== PROSE.test(was);
    const why = unreadReason(file, { from, head, crossesProse });
    if (why === "risky") risky.push(noPatch);
    else if (why) unread.push(`${filename}: ${why}`);
  }
  return { unread, risky };
}

/** True when a prose file's patch names the allow token, so the lane check can say it saw it and let it pass (#869). */
export function allowInProse(files) {
  return files.some((file) => typeof file.patch === "string" && isProse(file) && ALLOW.test(file.patch));
}

/** The lines of each hunk as `{ mark, allow, at }`. `at` is the line's place in the new file (a removed line takes the
 * place of the next one), so a distance is the same above an allow as below it. */
function hunks(lines) {
  const out = [];
  let at = 0;
  for (const line of lines) {
    const mark = line[0];
    if (mark === "@") {
      out.push([]);
      at = 0;
    } else if (mark === "\\" || !out.length) {
      continue; // "\ No newline at end of file"
    } else {
      out.at(-1).push({ mark, allow: ALLOW.test(line), at });
      if (mark === " " || mark === "+") at++;
    }
  }
  return out;
}

/** Every reason the pull request isn't tied to an issue. Empty when it is. */
export function linkProblems({ body, branch, labels, author }) {
  if (author === "dependabot[bot]" || labels.includes("no-issue")) return [];
  const closes = CLOSES.exec(body);
  const named = BRANCH.exec(branch);
  const problems = [];
  if (!closes) problems.push("The description needs `Closes #<issue>` (or Fixes / Resolves).");
  if (!named) problems.push(`The branch "${branch}" must look like feat/<issue>-short-name or fix/<issue>-short-name.`);
  if (closes && named && closes[1] !== named[1]) problems.push(`The branch names issue #${named[1]} but the description closes #${closes[1]}.`);
  return problems;
}

/** Each file the pull request leaves under docs/insights/ that isn't a record exactly as the writer writes it, as
 * "path: why". A removed file leaves nothing to check. Throws when GitHub can't give a file's content at the head. */
function insightsProblems(repo, head, files) {
  const problems = [];
  for (const { filename, status } of files) {
    if (!INSIGHTS.test(filename) || status === "removed") continue;
    let file;
    try {
      file = JSON.parse(gh(`repos/${repo}/contents/${filename.split("/").map(encodeURIComponent).join("/")}?ref=${head}`));
    } catch (error) {
      throw new Error(`${filename}: ${String(error.stderr || error.message).trim()}`);
    }
    let why = null;
    if (file.type !== "file") why = "not a plain file";
    else if (file.size > CAP) why = `over ${CAP} bytes`;
    else if (file.encoding !== "base64" || typeof file.content !== "string") throw new Error(`GitHub didn't send ${filename}'s content.`);
    else why = recordProblem(filename, Buffer.from(file.content, "base64"));
    if (why) problems.push(`${filename}: ${why}. A file under docs/insights/ must be a record insights.mjs wrote, as \`land --verify\` checks it.`);
  }
  return problems;
}

/** True when `rev` in the checkout that holds this script (main's HEAD by default) has committed
 * changelog.d/README.md: the repo uses fragments. */
function usesFragments(rev = "HEAD") {
  try {
    git(["cat-file", "-e", `${rev}:${FRAGMENT_README}`], { cwd: checkoutRoot() });
    return true;
  } catch {
    return false; // cat-file -e says only yes or no: no README at HEAD is its no.
  }
}

/** One entry per path, the first: a file GitHub lists twice counts once, and can't stand in for one it left out. */
function distinct(files) {
  const seen = new Set();
  return files.filter((f) => !seen.has(f.filename) && seen.add(f.filename));
}

/** Why GitHub's list and totals can't be counted, or null. `cut` when the list stops at GitHub's cap. */
function listProblem(pull, files, pr) {
  const { changed_files: changed, additions, deletions } = pull;
  if (![changed, additions, deletions].every(Number.isInteger)) return { why: `GitHub gave no file or line count for #${pr}, so the size can't be counted.` };
  if (changed > MAX_FILES) return { cut: true, why: `GitHub listed ${files.length} of the ${changed} files #${pr} changes, twice (its list stops at ${MAX_FILES}), so the size can't be counted. Split the pull request.` };
  if (files.length !== changed) return { why: `GitHub listed ${files.length} different files, but #${pr} changes ${changed}, so the size can't be counted.` };
  const sum = files.reduce((total, f) => total + (f.additions ?? 0) + (f.deletions ?? 0), 0);
  if (sum !== additions + deletions) return { why: `#${pr}'s files add up to ${sum} changed lines, but #${pr} says ${additions + deletions}, so the size can't be counted.` };
  return null;
}

/** The pull request, its files, then the pull request again, so the files belong to the head both reads name. */
function read(repo, pr) {
  const first = JSON.parse(gh(`repos/${repo}/pulls/${pr}`));
  const files = distinct(pages(`repos/${repo}/pulls/${pr}/files`));
  return { first, files, pull: JSON.parse(gh(`repos/${repo}/pulls/${pr}`)) };
}

export function main(argv) {
  const { pr, repo, head } = prArgs(argv);
  if (!pr || !repo || !SHA.test(head ?? "")) {
    console.error("Usage: pr-rules.mjs <n> --repo <owner>/<name> --head <40-character sha>");
    return 2;
  }
  let got;
  let problem;
  // A list that doesn't add up is read once more, then decided: a retry every sweep would never end.
  for (let round = 0; round < 2; round++) {
    try {
      got = read(repo, pr);
    } catch (error) {
      console.error(`Couldn't read #${pr} from the API: ${String(error.stderr || error.message).trim()}`);
      return 2;
    }
    const moved = [got.first, got.pull].find((p) => p.head?.sha !== head);
    if (moved) {
      console.error(`The head moved: #${pr} is at ${moved.head?.sha}, not ${head}. Check the new head.`);
      return 1;
    }
    problem = listProblem(got.pull, got.files, pr);
    if (!problem) break;
  }
  if (problem) {
    console.error(problem.cut ? `${problem.why} That's a fail, never a pass.` : `${problem.why} That's never a pass: try again next sweep.`);
    return problem.cut ? 1 : 2;
  }
  const { pull, files } = got;
  const labels = (pull.labels ?? []).map((l) => l.name);
  const branch = pull.head.ref ?? "";
  let body;
  let marked;
  let lines;
  let hint = "";
  try {
    const proved = trustedPullText(repo, pull);
    body = proved ? pull.body ?? "" : "";
    // Read now: a later edit check, such as the closing issue's, sets a route of its own. Where GraphQL failed another
    // way, the line names the route and the fallback (#2056).
    if (!proved) hint = recordHint(pr) || (graphqlFailed() ? undecided(`pr-rules' description check on #${pr}`) : "");
    marked = markBinaries(repo, head, files);
    lines = measure(marked, generated(changedPaths(files))).total;
  } catch (error) {
    console.error(`The size can't be counted: ${error.message}`);
    return 2;
  }
  const problems = linkProblems({ body, branch, labels, author: pull.user?.login });
  const tooBig = sizeProblem(lines, { labels, body });
  if (tooBig) problems.push(tooBig);
  problems.push(...unresolvedNewProblems(files));
  // A base that moved between the two reads proves nothing about the old entry.
  const base = got.first.base?.sha === pull.base?.sha ? pull.base?.sha : undefined;
  const { unread, risky } = unreadFiles(marked, { base, head });
  problems.push(...unread.map((why) => `${why}. A change that can't be read fails.`));
  try {
    problems.push(...insightsProblems(repo, head, files));
  } catch (error) {
    console.error(`Couldn't read a file #${pr} changes under docs/insights/ at ${head}, so it can't pass. ${error.message}`);
    return 2;
  }
  if (touchesDecisions(files)) {
    problems.push(...citationProblems(body, files));
    try {
      problems.push(...signoffCheck(pull.base?.sha ?? "", head).problems.map((p) => `${p} (who-decides.md, #2390)`));
    } catch (error) {
      console.error(`Couldn't check the decisions #${pr} adds at ${head}, so it can't pass (fetch the head first): ${error.message}`);
      return 2;
    }
  }
  let scanned;
  try {
    scanned = scanProblems(files, head);
  } catch (error) {
    for (const problem of problems) console.error(problem);
    console.error(`Couldn't run the suspicious-code scan on #${pr}'s files at ${head}, so it can't pass: ${error.message}`);
    return 2;
  }
  problems.push(...scanned.problems);
  if (usesFragments()) {
    // A merge base without the README means the pull request predates the switch. One this checkout can't find applies
    // the rules: never a pass on what can't be read.
    const from = localMergeBase(base, head);
    problems.push(...changelogProblems(files, labels, { switched: !from || usesFragments(from) }));
  }
  if (isReleaseBump(files)) {
    try {
      problems.push(...pullRehearsalProblems({ repo, head, pull, body, files }));
    } catch (error) {
      for (const problem of problems) console.error(problem);
      console.error(`Couldn't read #${pr}'s rehearsal record or main's commit, so the release bump can't pass: ${String(error.stderr || error.message).trim()}`);
      return 2;
    }
  }
  const closes = CLOSES.exec(body)?.[1];
  let secrets;
  try {
    secrets = exfil({ repo, files: marked, base, head, closes, gh });
  } catch (error) {
    for (const problem of problems) console.error(problem);
    console.error(`Couldn't check #${pr} for new secret reads, so it can't pass: ${String(error.stderr || error.message).trim()}`);
    return 2;
  }
  problems.push(...secrets.problems);
  for (const problem of problems) console.error(problem);
  if (hint) console.error(`The description can't be verified. ${hint}`);
  if (scanned.skipped) console.error(`The suspicious-code scan didn't run: ${scanned.skipped}. Fetch it into this checkout to see what the gate's scan will say.`);
  if (secrets.problems.length && graphqlRefused()) console.error("An `Allows:` line in the closing issue counts here only when that issue's body has a body record (#1691).");
  const failed = problems.length > 0;
  if (!failed) console.log(`#${pr} @ ${head}: ${closes ? `closes #${closes} from ${branch}` : "needs no issue link"}, ${lines} changed lines.`);
  for (const line of secrets.allowed) console.log(line);
  const touches = [...secrets.risky, ...(failed ? [] : [...allowTouches(marked), ...risky])];
  if (touches.length) console.log(`Lane: risky, needs \`pr-security\` (${touches.length}): ${touches.slice(0, 5).join("; ")}${touches.length > 5 ? "; and more" : ""}.`);
  else if (!failed && allowInProse(files)) console.log("Lane: standard (allow token in prose only)");
  return failed ? 1 : 0;
}

/** True when node started this file, also through a symlinked file or folder: import.meta.url is the real path, so
 * argv[1] is resolved to its real path too (#506, as in pr-size.mjs, #439). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
