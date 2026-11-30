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
// (#871), including moving that list. An unread change needs Git evidence of binary contents or an unchanged
// regular-file blob. An unread rename also needs to keep its role in the code scan (#878, #953).
// pnpm cooldown exceptions, policy reductions, unreadable workspace YAML, any other spelling or place of those
// settings, and any change to a Dependabot config are risky (#938).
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
import { SHA, localMergeBase, readablePatch, unreadReason } from "./lane-evidence.mjs";
import { generated, markBinaries, measure, sizeProblem } from "./pr-size.mjs";
import { trustedPullText } from "./pr-size-trust.mjs";

const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)\b/i;
const BRANCH = /^(?:feat|fix)\/(\d+)-[a-z0-9][a-z0-9-]*$/;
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
// The project's list of outbound domains (#871): a line added to it clears a domain like an allow clears a hit.
const DOMAIN_LIST = /(?:^|\/)allowed-domains\.txt$/i;
const WORKSPACE = /(?:^|\/)pnpm-workspace\.yaml$/i;
const AGE_EXCLUDE = "minimumReleaseAgeExclude";
const DEFAULT_AGE = 1440; // pnpm 11 and 12 measure the cooldown in minutes.
const EXACT_PACKAGE = /^(?:@[\w.-]+\/)?[\w.-]+@(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[a-z\d-]+(?:\.[a-z\d-]+)*)?(?:\+[a-z\d-]+(?:\.[a-z\d-]+)*)?$/i;
const ISSUE_LINK = /(?:^|[\s[<(])(?:#[1-9]\d*|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/[1-9]\d*)\b/i;
const BASELINE_AGE = 10080; // A new workspace file starts from the packs' seven days, not pnpm's one.
// Any spelling of the settings (camelCase, kebab, env var, flag) and any sibling key such as an exclude list or an
// ignore switch. A new Dependabot config or a change to one is risky whatever it says.
const POLICY_NAME = /minimum[-_.]?release[-_.]?age|trust[-_.]?policy/i;
const DEPENDABOT = /(?:^|\/)dependabot\.ya?ml$/i;
const ESCAPED = /\\u\{([0-9a-f]{1,6})\}|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi;
const YAML_QUOTED = /'(?:[^']|'')*'|"(?:[^"\\]|\\.)*"/;
const YAML_STRING = new RegExp(`^(?:${YAML_QUOTED.source})$`);

/** True when the file is prose now and was before a rename: nothing in it is code the scanner reads. */
const isProse = ({ filename, previous_filename: was }) => PROSE.test(filename) && (!was || PROSE.test(was));

/** Risky edits, as "file: why". Git evidence is required when GitHub gives no readable patch. */
export function allowTouches(files, { base, head } = {}) {
  const touches = [];
  let from;
  for (const file of files) {
    const { filename, previous_filename: was, patch, status, binary, additions, deletions } = file;
    const domainList = DOMAIN_LIST.test(filename) || DOMAIN_LIST.test(was ?? "");
    const lines = typeof patch === "string" ? patch.split("\n") : [];
    const before = touches.length;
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
    // A truncated patch can still show an allow, but only a complete patch proves how many lines changed.
    if (touches.length !== before || readablePatch(lines, additions, deletions)) continue;
    const canProve = ["modified", "changed", "renamed"].includes(status) || (status === "added" && binary);
    if (additions !== 0 || deletions !== 0 || lines.some((line) => line.trim()) || !canProve) {
      touches.push(`${filename}: changed text with no patch to read`);
      continue;
    }
    from ??= localMergeBase(base, head);
    const why = unreadReason(file, { from, head, crossesProse: renamed && PROSE.test(filename) !== PROSE.test(was) });
    if (why) touches.push(`${filename}: ${why}`);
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

// YAML keeps every character but the space (a non-breaking space, a zero-width one) inside a key or a value, so only
// spaces are trimmed: trim() would read a key with a non-breaking space (U+00A0) in front as the setting it is not.
const spaces = (text) => text.replace(/^ +| +$/g, "");

// Read the workspace format the packs use without loading a parser from the pull request. Unsupported
// YAML (including aliases, tags and multi-line scalars) is treated as unreadable, so it still goes to review.
function workspaceLine(raw, index) {
  if (/[\x00-\x1f\x7f\u0085\u2028\u2029]/.test(raw)) throw new Error("unsupported YAML whitespace");
  const quoted = new RegExp(YAML_QUOTED, "y");
  let end = 0;
  for (; end < raw.length; end++) {
    if (raw[end] === "#" && (end === 0 || raw[end - 1] === " ")) break;
    if (raw[end] !== "'" && raw[end] !== '"') continue;
    quoted.lastIndex = end;
    if (!quoted.exec(raw)) throw new Error("unclosed quote");
    end = quoted.lastIndex - 1;
  }
  return { indent: /^ */.exec(raw)[0].length, body: spaces(raw.slice(0, end)), comment: raw.slice(end), index };
}

function workspaceScalar(text) {
  if (YAML_STRING.test(text)) {
    return text[0] === "'" ? text.slice(1, -1).replaceAll("''", "'") : JSON.parse(text);
  }
  if (!text || /^[!&*|>%@`,[\]{}#"']|^[-?:](?: |$)|[\[\]{}]|:(?: |$)/.test(text)) {
    throw new Error("unsupported YAML scalar");
  }
  return text;
}

function workspaceValue(text, line) {
  if (text === "{}") return new Map();
  if (!text.startsWith("[") || !text.endsWith("]")) return workspaceScalar(text);
  const inside = spaces(text.slice(1, -1));
  if (!inside) return [];
  const tokens = inside.match(new RegExp(`${YAML_QUOTED.source}|[^,'"\\[\\]{}]+|,`, "g")) ?? [];
  if (tokens.join("") !== inside) throw new Error("unsupported YAML sequence");
  return tokens.map(spaces).filter((token) => token !== "").flatMap((token, index) => {
    if (index % 2 === 0 && token !== ",") return [{ value: workspaceScalar(token), line }];
    if (index % 2 === 1 && token === ",") return [];
    throw new Error("invalid YAML sequence");
  });
}

const sequenceItem = (body) => /^-(?: |$)/.test(body);
const YAML_PAIR = new RegExp(`^(${YAML_QUOTED.source}|[\\w./@*-]+):(?: +|$)(.*)$`);

function workspaceBlock(lines, start) {
  const { indent, body } = lines[start];
  const sequence = sequenceItem(body);
  const block = sequence ? [] : new Map();
  let index = start;
  while (lines[index]?.indent === indent && sequenceItem(lines[index].body) === sequence) {
    const line = lines[index++];
    if (sequence) {
      block.push({ value: workspaceScalar(spaces(line.body.slice(1))), line });
      continue;
    }
    const field = YAML_PAIR.exec(line.body);
    if (!field) throw new Error("expected a YAML mapping entry");
    const key = workspaceScalar(field[1]);
    if (block.has(key)) throw new Error("duplicate YAML key");
    const next = lines[index];
    const nested = next && (next.indent > indent || (next.indent === indent && sequenceItem(next.body)));
    let value = null;
    if (field[2]) value = workspaceValue(field[2], line);
    else if (nested) [value, index] = workspaceBlock(lines, index);
    block.set(key, value);
  }
  return [block, index];
}

const plain = (node) => node instanceof Map ? Object.fromEntries([...node].map(([key, item]) => [key, plain(item)]))
  : Array.isArray(node) ? node.map(({ value }) => plain(value)) : node;

function workspacePolicy(text) {
  const physical = text.split(/\r?\n/).map(workspaceLine);
  const lines = physical.filter(({ body }) => body);
  if (lines[0]?.body === "---" && lines[0].indent === 0) lines.shift();
  if (lines.at(-1)?.body === "..." && lines.at(-1).indent === 0) lines.pop();
  if (lines.length && lines[0].indent !== 0) throw new Error("unexpected YAML indentation");
  const [settings, end] = lines.length ? workspaceBlock(lines, 0) : [new Map(), 0];
  if (!(settings instanceof Map) || end !== lines.length) throw new Error("expected one YAML mapping");
  const age = settings.get("minimumReleaseAge");
  const trust = settings.get("trustPolicy");
  const excludes = settings.has(AGE_EXCLUDE) ? settings.get(AGE_EXCLUDE) : [];
  if ((age !== undefined && (typeof age !== "string" || !/^\d+$/.test(age) || !Number.isSafeInteger(Number(age)))) ||
      (trust !== undefined && !["no-downgrade", "off"].includes(trust)) || !Array.isArray(excludes)) {
    throw new Error("invalid pnpm cooldown policy");
  }
  const other = {};
  for (const [key, value] of settings) {
    if (POLICY_NAME.test(key) && !["minimumReleaseAge", "trustPolicy", AGE_EXCLUDE].includes(key)) other[key] = plain(value);
  }
  return { age: age === undefined ? undefined : Number(age), trust, other, excludes: excludes.map(({ value, line }) => {
    // The line above counts unless it is another entry: that entry's link is its own, not this one's.
    const prior = physical[line.index - 1];
    const above = prior && !sequenceItem(prior.body) ? prior.comment : "";
    return { value, line: line.index, linked: ISSUE_LINK.test(line.comment) || ISSUE_LINK.test(above) };
  }) };
}

/** The Git mode of `filename` in the commit's tree, walked one folder at a time. The Contents API shows a symlink to a
 * tracked file as that file, so only a tree entry's mode tells them apart. Throws when GitHub can't give a whole tree. */
function gitMode(repo, revision, filename) {
  const names = filename.split("/");
  let sha = revision;
  for (const [index, name] of names.entries()) {
    const tree = JSON.parse(gh(`repos/${repo}/git/trees/${sha}`));
    const entries = Array.isArray(tree.tree) ? tree.tree.filter(({ path }) => path === name) : [];
    if (tree.truncated !== false || entries.length !== 1) throw new Error("no readable Git tree");
    if (index === names.length - 1 || entries[0].type !== "tree") return entries[0].mode;
    sha = entries[0].sha;
  }
  throw new Error("no readable Git tree");
}

function readWorkspace(repo, revision, filename, touches) {
  try {
    if (!SHA.test(revision ?? "")) throw new Error("no pinned revision");
    const mode = gitMode(repo, revision, filename);
    if (!/^100(?:644|755)$/.test(mode)) {
      touches.push(`${filename}: is a symlink or not a regular file at ${revision}, so its policy is never followed`);
      return {};
    }
    const path = filename.split("/").map(encodeURIComponent).join("/");
    const file = JSON.parse(gh(`repos/${repo}/contents/${path}?ref=${revision}`));
    if (file.type !== "file" || file.encoding !== "base64" || typeof file.content !== "string") throw new Error("no workspace file");
    const data = Buffer.from(file.content, "base64");
    if (data.length !== file.size) throw new Error("incomplete workspace file");
    return workspacePolicy(new TextDecoder("utf-8", { fatal: true }).decode(data));
  } catch {
    touches.push(`${filename}: cannot parse pnpm workspace policy at ${SHA.test(revision ?? "") ? revision : "the merge base"}`);
    return {};
  }
}

/** Use counts to ignore reordering, then use the patch to locate the new occurrences in the head file. */
function addedExcludes(file, before = [], after = []) {
  if (!before.length) return after;
  const growth = new Map();
  for (const { value } of before) growth.set(value, (growth.get(value) ?? 0) - 1);
  for (const { value } of after) growth.set(value, (growth.get(value) ?? 0) + 1);
  const increased = after.filter(({ value }) => growth.get(value) > 0);
  if (!increased.length) return [];

  const patch = typeof file.patch === "string" ? file.patch.split("\n") : [];
  if (!readablePatch(patch, file.additions, file.deletions)) return increased;
  const oldExclusionLines = new Set(before.map(({ line }) => line));
  const added = new Set();
  let oldIndex = 0, newIndex = 0;
  for (const line of patch) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (header) {
      oldIndex = Number(header[1]) - 1;
      newIndex = Number(header[2]) - 1;
    } else if (line[0] === "+") added.add(newIndex++);
    else if (line[0] === "-") oldIndex++;
    else if (line[0] === " ") {
      // Removing a YAML key can move an unchanged line into the exclusion list.
      if (!oldExclusionLines.has(oldIndex++)) added.add(newIndex);
      newIndex++;
    }
  }
  for (const { value, line } of increased) {
    if (added.has(line)) growth.set(value, growth.get(value) - 1);
  }
  // If the patch cannot account for every new occurrence, check every candidate for that value.
  return increased.filter(({ value, line }) => added.has(line) || growth.get(value) > 0);
}

function workspaceTouches(repo, files, { base, head }, touches, problems) {
  let from;
  for (const file of files) {
    const { filename, status, previous_filename: previous } = file;
    const oldPath = previous ?? filename;
    const readBefore = !["added", "copied"].includes(status) && WORKSPACE.test(oldPath);
    const readAfter = status !== "removed" && WORKSPACE.test(filename);
    if (!readBefore && !readAfter) continue;
    if (readBefore && from === undefined) {
      try {
        from = localMergeBase(base, head) || (SHA.test(base ?? "") &&
          JSON.parse(gh(`repos/${repo}/compare/${base}...${head}`)).merge_base_commit?.sha) || "";
      } catch {
        from = ""; // No merge base means the old policy cannot clear the risky lane.
      }
    }
    const before = readBefore ? readWorkspace(repo, from, oldPath, touches) : { age: BASELINE_AGE, trust: "no-downgrade" };
    const after = readAfter ? readWorkspace(repo, head, filename, touches) : {};
    if ((after.age !== undefined && after.age < (before.age ?? DEFAULT_AGE)) ||
        (after.age === undefined && before.age !== undefined)) {
      touches.push(`${filename}: lowers or removes minimumReleaseAge`);
    }
    if (before.trust !== undefined && (after.trust === undefined || (before.trust === "no-downgrade" && after.trust !== before.trust))) {
      touches.push(`${filename}: weakens or removes trustPolicy`);
    }
    for (const key of new Set([...Object.keys(before.other ?? {}), ...Object.keys(after.other ?? {})])) {
      if (JSON.stringify(before.other?.[key]) !== JSON.stringify(after.other?.[key])) touches.push(`${filename}: changes ${JSON.stringify(key)}`);
    }
    for (const { value, linked } of addedExcludes(file, before.excludes, after.excludes)) {
      const entry = `${filename}: ${AGE_EXCLUDE} entry ${JSON.stringify(value.slice(0, 200))}`;
      touches.push(`${entry} added`);
      if (!linked) problems.push(`${entry} needs an issue link on its line or the line above.`);
      if (!EXACT_PACKAGE.test(value)) problems.push(`${entry} must pin an exact version.`);
    }
  }
}

/** The same settings outside a workspace file (.npmrc, package.json, a script's flag, an env var) and any change to a
 * Dependabot config. Escapes are decoded first, so "minimumReleaseAge" reads as what it spells. */
function policyTouches(files, touches) {
  const decode = (line) => line.replace(ESCAPED, (all, a, b, c) => {
    const code = parseInt(a ?? b ?? c, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
  for (const file of files) {
    const { filename, previous_filename: was, patch } = file;
    if (DEPENDABOT.test(filename) || DEPENDABOT.test(was ?? "")) touches.push(`${filename}: changes a Dependabot config`);
    else if (!WORKSPACE.test(filename) && !isProse(file) && typeof patch === "string" &&
        patch.split("\n").some((line) => (line[0] === "+" || line[0] === "-") && POLICY_NAME.test(decode(line)))) {
      touches.push(`${filename}: changes a pnpm cooldown or trust setting`);
    }
  }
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
  let body;
  let marked;
  let lines;
  try {
    body = trustedPullText(repo, pull) ? pull.body ?? "" : "";
    marked = markBinaries(repo, head, files);
    lines = measure(marked, generated(changedPaths(files))).total;
  } catch (error) {
    console.error(`The size can't be counted: ${error.message}`);
    return 2;
  }
  const problems = linkProblems({ body, branch, labels, author: pull.user?.login });
  const tooBig = sizeProblem(lines, { labels, body });
  if (tooBig) problems.push(tooBig);
  try {
    problems.push(...insightsProblems(repo, head, files));
  } catch (error) {
    console.error(`Couldn't read a file #${pr} changes under docs/insights/ at ${head}, so it can't pass. ${error.message}`);
    return 2;
  }
  const base = pull.base?.sha;
  const range = { base: got.first.base?.sha === base ? base : undefined, head };
  const workspaceRisks = [];
  workspaceTouches(repo, files, range, workspaceRisks, problems);
  policyTouches(files, workspaceRisks);
  for (const problem of problems) console.error(problem);
  if (!problems.length) {
    const closes = CLOSES.exec(body)?.[1];
    console.log(`#${pr} @ ${head}: ${closes ? `closes #${closes} from ${branch}` : "needs no issue link"}, ${lines} changed lines.`);
  }
  const touches = problems.length ? workspaceRisks : [...allowTouches(marked, range), ...workspaceRisks];
  if (touches.length) console.log(`Lane: risky, needs \`pr-security\` (${touches.length}): ${touches.slice(0, 5).join("; ")}${touches.length > 5 ? "; and more" : ""}.`);
  else if (!problems.length && allowInProse(files)) console.log("Lane: standard (allow token in prose only)");
  return problems.length ? 1 : 0;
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
