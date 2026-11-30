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
// (#871), including moving that list. Unread text changes and renames whose blob or checked role may have changed
// go to the risky lane (#878). The size check's known binaries keep their existing treatment.
// The allow token in a readable prose patch (.md, .mdx, .txt, .rst: #869) is exempt. A `Lane: risky` line sends the
// pull request to `pr-security`.
// The pull request comes from the API as data; none of its code runs.
// Exit 0: every rule holds. 1: a rule is broken, the head moved, or GitHub's file list stops short of the pull
// request (it lists at most 3000 files) on two reads in a row. 2: a usage or API error, or counts that don't add up
// on two reads in a row. Never a pass.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MAX_FILES, changedPaths, gh, pages, prArgs } from "./agent-files.mjs";
import { CAP, recordProblem } from "./insights-land.mjs";
import { generated, markBinaries, measure, sizeProblem } from "./pr-size.mjs";
import { checkoutRoot, git } from "./pr-size-trust.mjs";

const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)\b/i;
const BRANCH = /^(?:feat|fix)\/(\d+)-[a-z0-9][a-z0-9-]*$/;
const SHA = /^[0-9a-f]{40}$/;
const LOCAL_ONLY = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "", GIT_NO_REPLACE_OBJECTS: "1" };
// Any case: a path a case-insensitive disk folds onto docs/insights/ is checked too, and recordProblem refuses it.
const INSIGHTS = /^docs\/insights\//i;
// The allow comment of the suspicious-code scan (#838). It clears its own line and the next, and a decoder beside a
// runner is read in a window of 12 lines, so an edit that close to an allow, above or below, can change what it clears.
// Any letter case: the lane check may read more as an allow than the scanner clears, never less (#871).
const ALLOW = /suspicious-code-allow/i;
const REACH = 12;
const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@(?:\s|$)/;
// Prose the scanner never reads (files.ts SKIPPED): a changelog or a doc that names the token isn't an allow (#869).
// Only these extensions count. Any other file, an unknown or no extension, or a code file under docs/, is read as code.
const PROSE = /\.(?:md|mdx|txt|rst)$/i;
// The project's list of outbound domains (#871): a line added to it clears a domain like an allow clears a hit.
const DOMAIN_LIST = /(?:^|\/)allowed-domains\.txt$/i;

/** True when the file is prose now and was before a rename: nothing in it is code the scanner reads. */
const isProse = ({ filename, previous_filename: was }) => PROSE.test(filename) && (!was || PROSE.test(was));

function localMergeBase(base, head) {
  if (!SHA.test(base ?? "") || !SHA.test(head ?? "")) return "";
  try {
    // GitHub's PR diff starts at the merge base, which can differ from the target branch tip.
    const from = git(["merge-base", "--all", base, head], { cwd: checkoutRoot(), env: LOCAL_ONLY }).trim();
    return SHA.test(from) ? from : "";
  } catch {
    return ""; // An unavailable merge base leaves the blob unverified.
  }
}

function sameBaseBlob(from, path, sha) {
  if (!from || !path || !SHA.test(sha ?? "")) return false;
  try {
    const blob = git(["--literal-pathspecs", "ls-tree", "--full-tree", "--format=%(objecttype) %(objectname)", "-z", from, "--", path],
      { cwd: checkoutRoot(), env: LOCAL_ONLY });
    return blob === `blob ${sha}\0`;
  } catch {
    return false; // An unreadable base tree leaves the blob unverified.
  }
}

/** Risky edits, as "file: why", using GitHub's patch and the size check's binary marks. Without a readable patch,
 * allow only known binaries or unchanged text blobs in the same checked role at the PR's merge base (#878). */
export function allowTouches(files, { base, head } = {}) {
  const touches = [];
  let from;
  for (const file of files) {
    const { filename, previous_filename: was, patch, status, binary, additions, deletions } = file;
    const domainList = DOMAIN_LIST.test(filename) || DOMAIN_LIST.test(was ?? "");
    if (status === "renamed" && was && domainList) {
      touches.push(`${filename}: changes the path of an allowed-domains list`);
      continue;
    }
    const lines = typeof patch === "string" ? patch.split("\n") : [];
    const before = touches.length;
    if (domainList && lines.some((l) => l[0] === "+" || l[0] === "-")) touches.push(`${filename}: changes the allowed-domains list`);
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
    // A header alone cannot show what changed. Preserve any allow touches already found by the old parser.
    if (touches.length !== before || binary || lines.some((line, i) => HUNK_HEADER.test(line) && /^[ +\-]/.test(lines[i + 1] ?? ""))) continue;
    if (status === "renamed" && was && PROSE.test(filename) !== PROSE.test(was)) {
      touches.push(`${filename}: moves text into or out of the code scan with no patch to read`);
      continue;
    }
    if (additions || deletions || !["modified", "changed", "renamed"].includes(status)) {
      touches.push(`${filename}: changed text with no patch to read`);
      continue;
    }
    from ??= localMergeBase(base, head);
    const previous = status === "renamed" ? was : filename;
    if (!sameBaseBlob(from, previous, file.sha)) touches.push(`${filename}: change with no patch and no matching base blob`);
  }
  return touches;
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
  const problems = linkProblems({ body: pull.body ?? "", branch, labels, author: pull.user?.login });
  let marked;
  let lines;
  try {
    marked = markBinaries(repo, head, files);
    lines = measure(marked, generated(changedPaths(files))).total;
  } catch (error) {
    console.error(`The size can't be counted: ${error.message}`);
    return 2;
  }
  const tooBig = sizeProblem(lines, { labels, body: pull.body ?? "" });
  if (tooBig) problems.push(tooBig);
  try {
    problems.push(...insightsProblems(repo, head, files));
  } catch (error) {
    console.error(`Couldn't read a file #${pr} changes under docs/insights/ at ${head}, so it can't pass. ${error.message}`);
    return 2;
  }
  for (const problem of problems) console.error(problem);
  if (problems.length) return 1;
  const closes = CLOSES.exec(pull.body ?? "")?.[1];
  console.log(`#${pr} @ ${head}: ${closes ? `closes #${closes} from ${branch}` : "needs no issue link"}, ${lines} changed lines.`);
  const base = pull.base?.sha;
  const touches = allowTouches(marked, { base: got.first.base?.sha === base ? base : undefined, head });
  if (touches.length) console.log(`Lane: risky, needs \`pr-security\` (${touches.length}): ${touches.slice(0, 5).join("; ")}${touches.length > 5 ? "; and more" : ""}.`);
  else if (allowInProse(files)) console.log("Lane: standard (allow token in prose only)");
  return 0;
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
