#!/usr/bin/env node
// The local gate only runs the loop's own branches (#131). Before `coordinate` step 6.1 checks out a pull
// request, run this from your checkout of main:
//   node own-branch.mjs <n> --repo owner/name
// It passes when the pull request's branch is in this repo, not a fork; its author is trusted and has write access or higher;
// the branch is feat/<issue>-<name> or fix/<issue>-<name>; and that issue has a claim from a trusted login with write
// access or higher, as a whole line in the claim's exact form: "Claimed by <session> at <time> · branch <name>".
// A Dependabot bump passes too, with no claim (#226): opened by dependabot[bot] from a dependabot/ branch in this
// repo, every commit Dependabot's and verified, and changing only dependency versions in existing package.json
// files and registry lockfiles, or the versions of existing require lines in go.mod with its go.sum lines (#531,
// dependabot-bump.mjs). A Go bump gets the same exit codes as an npm one.
// Every other pull request also needs each of its commits authored and committed by the owner or an approved account
// (#1452). A shared vendor or bot identity and an email with no linked account are refused. GitHub's web-flow passes as
// committer only on a verified commit. These are GitHub's links from emails, not signatures.
// With `require_signed_commits = true` under [identity] in docs/profile.toml as main has it committed (read through the
// API from the default branch, never from this folder, so a pull request can't turn it off for itself), every commit of
// such a pull request also needs GitHub's `verified` and an SSH signature whose public key is byte for byte one of the
// owner's or an approved person's signing keys (GET users/<login>/ssh_signing_keys), never a name (#1455). With it off,
// no signature is read. A key list that can't be read, or a switch written any other way, is exit 2.
// On a pass it prints the head's full sha. It reads the API only, and runs nothing from the pull request.
// Exit 0: the loop's own branch. 1: not, so never check it out or run it. 2: a usage or API error, including an
// access check with no answer (a proxy's 403, a 5xx, a rate limit, the network), or a bump's file list that doesn't
// match its pull request, whose head moved while it was read, or a commit list that can't be read in full. Only a real read, triage or none,
// or a 404 for the user, is "no write access". A claim from a login that can't be checked is dropped: exit 2 only
// when no checked writer claims the branch and some claimer couldn't be checked (#158). Where a proxy refuses the permission path, the token's own login
// is checked through the repo's `permissions` instead.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gateComments, loginOf, repoTrust, trustedAuthor } from "../../ask/scripts/github-records.mjs";
import { editRoute, graphqlFailed, undecided } from "../../ask/scripts/trust-live.mjs";
import { AccessUnknown, access, gh, pages, prArgs } from "./agent-files.mjs";
import { DEPENDABOT, Unsettled, dependabotBump } from "./dependabot-bump.mjs";

// Plain characters only after the dash, so the name is safe to write into a command or a claim line.
const BRANCH = /^(?:feat|fix)\/(\d+)-[A-Za-z0-9._-]+$/;
const ONLY = "The local gate only runs the loop's own branches.";
// One login for everyone who uses the tool, so it says nothing about whose agent made the commit.
const SHARED = new Set(["claude", "codex", "copilot"]);
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SWITCH = "require_signed_commits";
const ARMOR = ["-----BEGIN SSH SIGNATURE-----", "-----END SSH SIGNATURE-----"];
// GitHub's verification reasons, printed only from this list: the API's own text never reaches the output.
const REASONS = new Set(["expired_key", "not_signing_key", "gpgverify_error", "gpgverify_unavailable", "unknown_signature_type",
  "no_user", "unverified_email", "bad_email", "malformed_signature", "invalid", "bad_cert", "ocsp_pending", "ocsp_error", "ocsp_revoked"]);

/** Every file of pull request `pr`, read between two reads of it that name the same head and file count. */
function filesAt(repo, pr, pull) {
  const files = pages(`repos/${repo}/pulls/${pr}/files`);
  const again = JSON.parse(gh(`repos/${repo}/pulls/${pr}`));
  if (again.head?.sha !== pull.head?.sha) throw new Unsettled(`#${pr}'s head moved from ${pull.head?.sha} to ${again.head?.sha} while its files were read`);
  const listed = new Set(files.map((f) => f.filename)).size;
  if (listed !== pull.changed_files) throw new Unsettled(`GitHub listed ${listed} files, but #${pr} changes ${pull.changed_files}`);
  return files;
}

/** Pull request `pr`'s commit list, between two reads of it that name the same head and commit count. GitHub's list
 * stops at 250, which refusedCommits() sees as short. */
function commitsAt(repo, pr, pull) {
  let commits;
  let again;
  try {
    commits = pages(`repos/${repo}/pulls/${pr}/commits`);
    again = JSON.parse(gh(`repos/${repo}/pulls/${pr}`));
  } catch (error) {
    throw new Unsettled(`Couldn't read #${pr}'s commits from the API: ${String(error.stderr || error.message).trim()}`);
  }
  if (again.head?.sha !== pull.head?.sha || again.commits !== pull.commits) throw new Unsettled(`#${pr} moved while its commits were read`);
  return commits;
}

/** Why `account` can't stand as a commit's author or committer, or null when it's the owner's or an approved one. */
function refusedIdentity(account, trust) {
  const login = account?.login;
  if (!login) return "no linked account";
  const shared = SHARED.has(login.toLowerCase());
  // web-flow is GitHub's own committer, never anyone's author, whatever a list says.
  if (!shared && login !== "web-flow" && trustedAuthor({ user: account }, trust)) return null;
  const bot = account.type === "Bot" || login.endsWith("[bot]");
  return `${loginOf({ user: account })} (${shared || bot ? "a shared identity" : "not the owner or an approved account"})`;
}

/** Each identity the gate refuses, as "<short sha> <role>: <who>". Unsettled when `commits` isn't all of `pull`'s. */
function refusedCommits(pull, commits, trust) {
  const count = pull.commits;
  const shas = new Set(commits.map((c) => c?.sha).filter((sha) => /^[0-9a-f]{40}$/.test(sha ?? "")));
  if (!Number.isSafeInteger(count) || commits.length !== count || shas.size !== count || !shas.has(pull.head?.sha)) {
    throw new Unsettled(`Couldn't read all of #${pull.number}'s commits: GitHub listed ${shas.size} of ${count ?? "an unknown number"}, which must include the head`);
  }
  return commits.flatMap(({ sha, author, committer, commit }) => {
    const wrote = refusedIdentity(author, trust);
    // GitHub's committer on a merge or a web edit: only its verified signature shows GitHub made the commit.
    let committed;
    if (committer?.login !== "web-flow") committed = refusedIdentity(committer, trust);
    else committed = commit?.verification?.verified === true ? null : "web-flow (on a commit GitHub doesn't mark verified)";
    return [["author", wrote], ["committer", committed]].filter(([, why]) => why).map(([role, why]) => `${sha.slice(0, 8)} ${role}: ${why}`);
  });
}

/** The signing switch as main has it: docs/profile.toml committed on `repo`'s default branch, read through `read` (gh
 * api), never this folder's copy, which may be the pull request's own. False when main has no such file (a 404).
 * Unsettled when it can't be read for sure. */
export function signingSwitch(repo, read = gh) {
  let text;
  try {
    // With no ref, the contents API reads the default branch: never the pull request's base, which its opener picks.
    text = read("-H", "Accept: application/vnd.github.raw+json", `repos/${repo}/contents/docs/profile.toml`);
  } catch (error) {
    if (String(error.stderr ?? "").trim().endsWith("(HTTP 404)")) return false;
    throw new Unsettled(`Couldn't read docs/profile.toml on ${repo}'s default branch, so the signing switch is unknown: ${String(error.stderr || error.message).trim()}`);
  }
  if (typeof text !== "string") throw new Unsettled("GitHub gave no text for docs/profile.toml, so the signing switch is unknown");
  return readSwitch(text);
}

/** The switch in a profile's text. A line scan, no TOML parser: the name anywhere but once as a bare key under
 * [identity], set to true or false, is Unsettled (exit 2). */
export function readSwitch(text) {
  let table = "";
  let on = null;
  for (const line of text.split("\n")) {
    const hash = line.indexOf("#");
    const code = (hash < 0 ? line : line.slice(0, hash)).trim();
    if (code.startsWith("[")) table = code.slice(1, code.endsWith("]") ? -1 : undefined).trim();
    if (!code.includes("require_signed")) continue;
    const eq = code.indexOf("=");
    const value = code.slice(eq + 1).trim();
    if (table !== "identity" || eq < 0 || code.slice(0, eq).trim() !== SWITCH || on !== null || !["true", "false"].includes(value)) {
      throw new Unsettled(`docs/profile.toml names ${SWITCH} in a form the gate can't read for sure: write it once, as ${SWITCH} = true or false under [identity]`);
    }
    on = value === "true";
  }
  return on === true;
}

/** The bytes of strict base64 text, or null when it isn't (Buffer alone skips what it can't read). */
function base64(text) {
  const bytes = Buffer.from(text, "base64");
  return text.length && bytes.toString("base64") === text ? bytes : null;
}

/** The SSH wire-format string at `at` in `bytes`, as [its bytes, the next offset], or null when it runs past the end. */
function sshString(bytes, at) {
  if (at + 4 > bytes.length) return null;
  const end = at + 4 + bytes.readUInt32BE(at);
  return end <= bytes.length ? [bytes.subarray(at + 4, end), end] : null;
}

/** The key type a public-key blob names first, or null. */
function keyType(blob) {
  const type = sshString(blob, 0)?.[0];
  return type?.length ? type.toString("latin1") : null;
}

/** The public-key blob, as base64, inside an armored SSH signature (SSHSIG); null for none, GPG or damaged text. */
export function signatureKey(signature) {
  if (typeof signature !== "string" || signature.length > 65536) return null;
  const lines = signature.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length < 3 || lines[0] !== ARMOR[0] || lines.at(-1) !== ARMOR[1]) return null;
  const bytes = base64(lines.slice(1, -1).join(""));
  if (!bytes || bytes.length < 10 || bytes.toString("latin1", 0, 6) !== "SSHSIG" || bytes.readUInt32BE(6) !== 1) return null;
  const key = sshString(bytes, 10)?.[0];
  return key && keyType(key) ? key.toString("base64") : null;
}

/** A signing key from the API ("<type> <base64>") as its blob's base64, when the blob names that type; else null. */
export function trustedKey(entry) {
  const [type, text] = String(entry?.key ?? "").trim().split(" ").filter(Boolean);
  const blob = text ? base64(text) : null;
  return blob && keyType(blob) === type ? text : null;
}

/** Every SSH signing key of the owner and the approved people (bots have none). Unsettled when a list can't be read. */
function trustedKeys(trust, keysOf) {
  const logins = new Set([trust.owner, ...trust.accounts].filter((a) => typeof a === "string" && !a.endsWith("[bot]")).map((a) => a.toLowerCase()));
  const keys = new Set();
  for (const login of logins) {
    let list;
    try {
      list = keysOf(login);
    } catch (error) {
      throw new Unsettled(`Couldn't read ${login}'s SSH signing keys, so no signature can be checked: ${String(error.stderr || error.message).trim()}`);
    }
    if (!Array.isArray(list)) throw new Unsettled(`GitHub gave no list of ${login}'s SSH signing keys, so no signature can be checked`);
    for (const entry of list) keys.add(trustedKey(entry));
  }
  keys.delete(null);
  return keys;
}

/** Why a commit's verification doesn't stand: "unsigned", "unknown key" or "bad signature (…)". Null when it does. */
function refusedSignature(verification, keys) {
  const { verified, reason, signature } = verification ?? {};
  if (!signature || reason === "unsigned") return "unsigned";
  if (verified !== true) return reason === "unknown_key" ? "unknown key" : `bad signature (GitHub: ${REASONS.has(reason) ? reason : "an unlisted reason"})`;
  return keys.has(signatureKey(signature)) ? null : "unknown key";
}

/** What dependabot-bump.mjs reads for pull request `pr`, through the API. */
function bumpReads(repo, pr, pull) {
  const contents = (path) => path.split("/").map(encodeURIComponent).join("/");
  return {
    files: () => filesAt(repo, pr, pull),
    commits: () => pages(`repos/${repo}/pulls/${pr}/commits`),
    mergeBase: () => {
      const base = JSON.parse(gh(`repos/${repo}/compare/${pull.base?.sha}...${pull.head?.sha}`)).merge_base_commit?.sha;
      if (!/^[0-9a-f]{40}$/.test(base ?? "")) throw new Unsettled(`GitHub gave no merge base for #${pr}`);
      return base;
    },
    text: (path, sha) => gh("-H", "Accept: application/vnd.github.raw+json", `repos/${repo}/contents/${contents(path)}?ref=${sha}`),
  };
}

/**
 * Pass for the loop's own branch: in `repo`, opened by a writer, and named by a trusted writer's claim on its issue; or a
 * Dependabot bump in `repo`. `commentsOf(issue)` lists that issue's comments; `sort(logins)` returns `{ writers,
 * unchecked }` as agent-files.mjs's access() does. `bump` reads evidence for a Dependabot update.
 * `loadTrust()` reads the owner and approved accounts; `commitsOf()` lists the pull request's commits. `signing.on()`
 * reads the switch and `signing.keysOf(login)` that login's SSH signing keys; left out, signatures aren't read.
 */
export function ownBranch(repo, pull, commentsOf, sort, bump, loadTrust, commitsOf, signing = { on: () => false }) {
  const { ref = "", sha, repo: from } = pull.head ?? {};
  const where = from?.full_name;
  if (where?.toLowerCase() !== repo.toLowerCase()) return { pass: false, why: `The branch is in ${where ?? "a repository that's gone"}, not ${repo}. ${ONLY}` };
  if (pull.user?.login === DEPENDABOT) return dependabotBump(pull, bump);
  const issue = ref.match(BRANCH)?.[1];
  if (!issue) return { pass: false, why: `${ref} isn't a feat/<n>- or fix/<n>- branch with only letters, digits, dots, dashes and underscores after the dash. ${ONLY}` };
  const author = pull.user?.login;
  const opener = author ? sort([author]) : { writers: new Set(), unchecked: new Map() };
  if (opener.unchecked.has(author)) throw new AccessUnknown(opener.unchecked.get(author));
  if (!opener.writers.has(author)) return { pass: false, why: `#${pull.number} was opened by ${author ?? "a deleted account"} without write access. ${ONLY}` };
  const trust = loadTrust();
  if (!trustedAuthor(pull, trust)) return { pass: false, why: `#${pull.number} was opened by an account outside the trusted list. ${ONLY}` };
  // The whole line, in the claim's form. Backticks around the branch come as a pair or not at all.
  const claim = new RegExp(`^Claimed by \\S.* at \\S.* · branch (?:${escape(ref)}|\`${escape(ref)}\`)$`);
  const { comments, withheld } = gateComments(commentsOf(issue), trust, (body) => body.split(/\r?\n/).some((line) => claim.test(line)), repo);
  if (withheld.length) {
    // Where GraphQL answered, an edited claim is decided; any other route leaves it open, and says so (#2056).
    const open = graphqlFailed() ? `\n${undecided(`own-branch's claim check on #${issue}`)}` : "";
    return { pass: false, why: `No claim comment can establish ${ref} while the gate can't verify an edited claim on #${issue}. Route tried: ${editRoute()}. ${ONLY}${open}` };
  }
  const claimers = comments.map((c) => c.user?.login).filter(Boolean);
  const { writers, unchecked } = sort([...new Set(claimers)]);
  if (!writers.size && unchecked.size) throw new AccessUnknown([...unchecked.values()][0]);
  if (!writers.size) {
    return { pass: false, why: `No claim comment on #${issue} names ${ref} as a whole claim line from a trusted login with write access. ${ONLY}` };
  }
  const commits = commitsOf();
  const refused = refusedCommits(pull, commits, trust);
  if (refused.length) {
    return { pass: false, why: `#${pull.number} has commits whose identity isn't the owner's or an approved account's:\n${refused.join("\n")}\n${ONLY}` };
  }
  if (signing.on()) {
    const keys = trustedKeys(trust, signing.keysOf);
    const unsigned = commits.flatMap(({ sha, commit }) => {
      const why = refusedSignature(commit?.verification, keys);
      return why ? [`${sha.slice(0, 8)} signature: ${why}`] : [];
    });
    if (unsigned.length) {
      return { pass: false, why: `#${pull.number} has commits not signed by an SSH signing key of the owner or an approved account:\n${unsigned.join("\n")}\n${ONLY}` };
    }
  }
  const claimer = comments.find((c) => writers.has(c.user?.login));
  return { pass: true, why: `${sha}: ${ref} is this loop's branch for #${issue}, claimed by ${loginOf(claimer)}` };
}

export function main(argv) {
  const { pr, repo } = prArgs(argv);
  if (!pr || !repo) {
    console.error("Usage: own-branch.mjs <n> --repo <owner>/<name>");
    return 2;
  }
  let r;
  try {
    const pull = JSON.parse(gh(`repos/${repo}/pulls/${pr}`));
    r = ownBranch(repo, pull, (issue) => pages(`repos/${repo}/issues/${issue}/comments`), (logins) => access(repo, logins), bumpReads(repo, pr, pull), () => repoTrust(repo, gh), () => commitsAt(repo, pr, pull),
      { on: () => signingSwitch(repo), keysOf: (login) => pages(`users/${encodeURIComponent(login)}/ssh_signing_keys`) });
  } catch (error) {
    // An access check with no answer is an API error, never "no write access": exit 2, so the next sweep retries.
    const why = error instanceof AccessUnknown || error instanceof Unsettled ? error.message : `Couldn't read #${pr} from the API: ${String(error.stderr || error.message).trim()}`;
    console.error(`${why}. Check nothing out.`);
    return 2;
  }
  (r.pass ? console.log : console.error)(r.why);
  return r.pass ? 0 : 1;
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
