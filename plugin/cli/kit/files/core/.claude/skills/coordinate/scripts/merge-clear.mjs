// The organizer's clear as the exception (#2041, decision 2041-1). Opt-in: only a project whose docs/profile.toml sets
// `[lanes] merge_clear = "exception"` reads a clear.
// A pull request merges when either holds at its exact head sha:
// - a clear: a trusted, unedited comment on the pull request or the coordination issue whose first line is exactly
//   `Clear · PR #<pr> @ <sha>` (trailing spaces aside);
// - the exception, all four at once:
//   1. gate: a trusted, unedited comment's first line is `Checks: pass @ <sha>`, and no trusted comment says
//      `Checks: fail @ <sha>` (merge.mjs's gatePass, passed in);
//   2. review: a trusted, unedited comment's first line is `Code review: approve @ <sha>`, and no trusted comment's first
//      line is `Code review: request changes @ <sha>`;
//   3. nothing parked: no `needs-human`, `on-hold` or `size-exception` label on the pull request or its issue;
//   4. normal lane, allowed paths only: the issue (from the branch, feat/<n>- or fix/<n>-) has `lane:normal` or
//      `lane:tiny` and neither it nor the pull request has `lane:risky`; and no changed path is protected (PROTECTED).
// Anything it can't read counts as failed, so the pull request needs a clear: if unsure, ask for one.
import { parseToml } from "../../writing-for-people/scripts/prose-toml.mjs";
import { LOCKFILES } from "./pr-size.mjs";

export const CLEAR_KEY = "merge_clear";
export const PARKING_LABELS = ["needs-human", "on-hold", "size-exception"];
const NORMAL_LANES = new Set(["lane:normal", "lane:tiny"]);
// GitHub lists at most 3,000 files of a pull request: at the cap, the paths can't be proved allowed.
const MAX_FILES = 3000;
const BRANCH = /^(?:feat|fix)\/([1-9]\d{0,9})-/;

/**
 * Paths that always need the organizer's clear, any case, at any depth. Each group is one line of Rule A's list.
 * Leans wide: a path wrongly listed only costs a clear.
 */
export const PROTECTED = [
  // Agent instructions: the agent folders, instruction files, skills and prompts.
  ["agent instructions", /(?:^|\/)(?:\.agents|\.claude|\.codex|\.cursor|\.github\/copilot[^/]*)(?:\/|$)|(?:^|\/)(?:AGENTS(?:\.override)?|CLAUDE(?:\.local)?|GEMINI)\.md$|(?:^|\/)skills?\/|(?:^|\/)prompts?(?:\/|$)|\.prompt(?:\.[a-z]+)?$|(?:^|\/)SKILL\.md$/i],
  // Build pipelines, git hooks and everything under .github/, and the config a hook or a pipeline reads.
  ["build pipelines, git hooks or .github", /^\.github\/|(?:^|\/)(?:\.githooks|\.husky)\/|(?:^|\/)(?:\.gitlab-ci\.ya?ml|\.circleci\/|azure-pipelines\.ya?ml|Jenkinsfile|\.pre-commit-config\.ya?ml|lefthook\.ya?ml|\.gitattributes|\.gitmodules)/i],
  // Dependency manifests and lockfiles.
  ["dependency manifests or lockfiles", /(?:^|\/)(?:package\.(?:json5?|ya?ml)|pnpm-workspace\.ya?ml|go\.mod|go\.work|Cargo\.toml|pyproject\.toml|requirements[^/]*\.txt|Pipfile|setup\.py|setup\.cfg|Gemfile|composer\.json|Podfile|pubspec\.yaml|build\.gradle(?:\.kts)?|pom\.xml|mix\.exs|deno\.jsonc?)$/i],
  ["dependency manifests or lockfiles", /(?:^|\/)\.(?:npmrc|yarnrc(?:\.ya?ml)?|pnpmfile\.c?js)$/i],
  ["dependency manifests or lockfiles", LOCKFILES],
  // Release and deploy config.
  ["release or deploy config", /(?:^|\/)(?:RELEASING\.md|CHANGELOG\.md|release\.config\.[^/]+|release-please[^/]*|wrangler\.(?:toml|jsonc?)|Dockerfile[^/]*|docker-compose[^/]*|compose\.ya?ml|fly\.toml|vercel\.json|netlify\.toml|app\.ya?ml|Procfile|[^/]*deploy[^/]*|cloudbuild\.ya?ml|terraform\/|[^/]*\.tf)$|(?:^|\/)(?:deploy|release|infra)\//i],
  ["release or deploy config", /(?:^|\/)\.(?:releaserc[^/]*|changeset\/|env\.example)$/i],
  // Security-path code: sign-in, access, secrets, crypto and the outbound allow lists.
  ["security-path code", /(?:^|\/)(?:auth|authn|authz|authorized-parties|clerk|security|secrets?|crypto|permissions?|access|sessions?|middleware|csrf|cors|oauth|sso|request-guards|request-limits|rate-limit|site-gate|turnstile|password)(?:\/|\.[^/]*$|[-_][^/]*(?:\/|$))|(?:^|\/)(?:SECURITY\.md|allowed-domains\.txt|trust[^/]*\.(?:mjs|js|ts|json))$/i],
  // The project's own automation level and risk dial.
  ["agent instructions", /^docs\/(?:stack\.md|profile\.toml)$/i],
];

/** The groups `path` falls in, as Rule A names them, without repeats. */
export const protectedGroups = (path) => [...new Set(PROTECTED.filter(([, re]) => re.test(path)).map(([name]) => name))];

/** The scalar value of [lanes] <key> as text, or undefined when unset. Throws on an unreadable setting. */
export function lanesValue(text, key) {
  let lanes;
  try {
    ({ lanes } = parseToml(String(text ?? "")));
  } catch (error) {
    throw new Error(`docs/profile.toml contains TOML this can't read (${error.message})`, { cause: error });
  }
  if (!lanes || typeof lanes !== "object" || Array.isArray(lanes) || !Object.hasOwn(lanes, key)) return undefined;
  const value = lanes[key];
  if (typeof value === "string" || typeof value === "boolean" || (Number.isSafeInteger(value) && value >= 0)) {
    return String(value);
  }
  throw new Error(`docs/profile.toml sets [lanes] ${key} in a form this can't read`);
}

/** The clear mode from profile text: "off" or "exception". Throws on any other value. */
export function clearMode(text) {
  const value = lanesValue(text, CLEAR_KEY);
  if (value === undefined || value === "off") return "off";
  if (value === "exception") return "exception";
  throw new Error(`docs/profile.toml sets [lanes] ${CLEAR_KEY} = "${value}"; only "exception" or "off" are read`);
}

/** The one clear line for `pr` at `sha`. */
export const clearLine = (pr, sha) => `Clear · PR #${pr} @ ${sha}`;
/** The one channel line after a merge without a clear. */
export const unclearedLine = (pr, sha) => `Merged without clear · PR #${pr} @ \`${sha}\` · gate and review passed at this head`;

const firstLine = (c) => String(c?.body ?? "").split(/\r?\n/)[0];
const unedited = (c) => typeof c?.created_at === "string" && c.updated_at === c.created_at;

/** The trusted, unedited comments among `comments` whose first line is exactly `line` (trailing spaces aside). */
export function withFirstLine(comments, line, trusted) {
  return comments.filter((c) => trusted(c) && unedited(c) && firstLine(c).replace(/[ \t]+$/, "") === line);
}

/** The id of a comment that clears `pr` at `sha`, or null. */
export function findClear(comments, { pr, sha }, trusted) {
  return withFirstLine(comments, clearLine(pr, sha), trusted)[0]?.id ?? null;
}

/** Why the code review at `sha` isn't a pass, or null. */
export function reviewProblem(comments, sha, trusted) {
  const changes = comments.filter((c) => trusted(c) && firstLine(c).startsWith(`Code review: request changes @ ${sha}`));
  if (changes.length) return `review: trusted comment ${changes.map((c) => c.id).join(", ")} requests changes at ${sha}`;
  if (withFirstLine(comments, `Code review: approve @ ${sha}`, trusted).length) return null;
  return `review: no trusted, unedited comment starts with Code review: approve @ ${sha}`;
}

const names = (labels) => (labels ?? []).map((l) => (typeof l === "string" ? l : l?.name)).filter((n) => typeof n === "string");

/**
 * Why the exception doesn't apply, as one line per failed condition, from what was read: `gate` (gatePass's answer),
 * the comments on the pull request, its labels, its issue's labels (null: no issue), and its changed paths
 * (null: the list can't be trusted complete).
 */
export function exceptionProblems({ sha, gate, comments, prLabels, issue, issueLabels, paths }, trusted) {
  const out = [];
  if (gate) out.push(`gate: ${gate}`);
  const review = reviewProblem(comments, sha, trusted);
  if (review) out.push(review);
  const parked = [...new Set([...names(prLabels), ...names(issueLabels)])].filter((n) => PARKING_LABELS.includes(n));
  if (parked.length) out.push(`parked: labelled ${parked.join(", ")}`);
  if (issue === null) out.push("lane: no issue from a feat/<n>- or fix/<n>- branch, so its lane is unknown");
  else {
    const lanes = [...names(prLabels), ...names(issueLabels)].filter((n) => n.startsWith("lane:"));
    if (lanes.includes("lane:risky")) out.push("lane: risky");
    else if (!names(issueLabels).some((n) => NORMAL_LANES.has(n))) out.push(`lane: issue #${issue} has no lane:normal or lane:tiny label`);
  }
  if (paths === null) out.push("paths: the changed files can't be listed in full");
  else {
    const hits = paths.flatMap((p) => protectedGroups(p).map((g) => `${p} (${g})`));
    if (hits.length) out.push(`paths: ${hits.slice(0, 5).join("; ")}${hits.length > 5 ? `; and ${hits.length - 5} more` : ""}`);
  }
  return out;
}

/** The issue number from a loop branch name, or null. */
export const issueOf = (ref) => BRANCH.exec(String(ref ?? ""))?.[1] ?? null;

/**
 * Reads what the decision needs over REST and decides: { clear: <comment id> }, { exception: true } or { problems }.
 * `gh(path)` returns parsed JSON (one call); `pages(path)` every page, flattened; `trusted(comment)` the author check;
 * `gatePass()` merge.mjs's gate answer (null on a pass). Throws when a read fails: the caller refuses the merge.
 */
export async function decideClear({ pr, repo, sha, coordination }, { gh, pages, trusted, gatePass }) {
  const prComments = pages(`repos/${repo}/issues/${pr}/comments?per_page=100`);
  const channel = coordination ? pages(`repos/${repo}/issues/${coordination}/comments?per_page=100`) : [];
  const clear = findClear([...prComments, ...channel], { pr, sha }, trusted);
  if (clear) return { clear };
  const record = gh(`repos/${repo}/pulls/${pr}`);
  if (record?.head?.sha !== sha) return { problems: [`head: the pull request's head is ${record?.head?.sha ?? "unknown"}, not ${sha}`] };
  const issue = issueOf(record?.head?.ref);
  const issueLabels = issue ? names(gh(`repos/${repo}/issues/${issue}`)?.labels) : null;
  const files = pages(`repos/${repo}/pulls/${pr}/files?per_page=100`);
  const complete = files.length < MAX_FILES && files.length === record?.changed_files;
  const paths = complete ? files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean)) : null;
  const problems = exceptionProblems({ sha, gate: await gatePass(), comments: prComments, prLabels: record?.labels,
    issue, issueLabels, paths }, trusted);
  return problems.length ? { problems } : { exception: true };
}
