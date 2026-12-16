// Apply trust.mjs to GitHub records while retaining the metadata their callers need.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { commandFor } from "./command-for.mjs";
import { approvedAccounts, authorTrust, isLogin, recordTrust, verifiedCommentText } from "./trust.mjs";
import { graphqlRefused, recordedBody } from "./body-record.mjs";
import { githubSlug, targetRepo } from "./trust-live.mjs";

/** Trust for live API results. The repository response supplies the owner, never the record. */
export function repoTrust(repo, gh, cwd = process.cwd()) {
  return trustFromRepo(JSON.parse(gh(`repos/${repo}`)), cwd);
}

/** The owner login of a repository fetched from GitHub. */
export function repositoryOwner(repository) {
  const owner = repository.owner?.login;
  if (!isLogin(owner) || owner.endsWith("[bot]") || owner.toLowerCase() === "ghost") {
    throw new Error("GitHub supplied no valid repository owner");
  }
  return owner;
}

/** Trust for a repository response the caller already read. */
export function trustFromRepo(repository, cwd = process.cwd()) {
  return { owner: repositoryOwner(repository), accounts: approvedAccounts(process.env, cwd) };
}

/** Trust for offline GitHub snapshots fetched for this checkout's origin. */
export function checkoutTrust(cwd = process.cwd()) {
  const how = commandFor("git", ["remote", "get-url", "origin"]);
  let owner;
  if (!how.why) {
    try {
      const url = execFileSync(how.file, how.args, { cwd, env: how.env, windowsVerbatimArguments: how.verbatim,
        encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      const login = githubSlug(url)?.split("/")[0];
      if (isLogin(login) && login.toLowerCase() !== "ghost") owner = login;
    } catch {
      // Without an origin, only explicitly approved accounts can count.
    }
  }
  return { owner, accounts: approvedAccounts(process.env, cwd) };
}

/** Read text only when trust.mjs accepts the author and any edits to this record. */
export const trustedText = (record, trust) => recordTrust(record, trust) !== "hostile";

/** Like trustedText, for a record fetched from the API just now: its node ID gets it checked against GitHub's edit data. */
export const verifiedText = (record, trust, repo) => verifiedRecords([record], trust, repo).has(record);

// An issue or a pull request, never a comment: only a thread's own text has a body record (#1691).
const isThread = (record) => (typeof record?.node_id === "string"
  ? record.node_id.startsWith("I_") || record.node_id.startsWith("PR_") : Number.isSafeInteger(record?.number));

// `repo` is "owner/name" on the gh host, { host, slug }, or by default the target repository from the origin or GH_HOST.
const asRepo = (repo) => (typeof repo === "string" ? { host: (process.env.GH_HOST || "github.com").toLowerCase(), slug: repo } : repo ?? targetRepo());

/**
 * The records among these, fetched from the API just now, whose text GitHub's edit data confirms. Where GitHub refused
 * GraphQL with HTTP 403, an issue or a pull request in `repo` also counts when a body record proves its text (#1691).
 */
export function verifiedRecords(records, trust, repo) {
  const target = asRepo(repo);
  // The same repository for the comments' REST route (#2056): a cloud seat's origin may name none.
  const verified = new Set(verifiedCommentText(records, trust, target?.host, target ?? undefined));
  if (!graphqlRefused()) return verified;
  for (const record of records) if (!verified.has(record) && isThread(record) && recordedBody(record, trust, target)) verified.add(record);
  return verified;
}

/** An author check for metadata outside a post's editable text, such as a pull request's branch. */
export const trustedAuthor = (record, trust) => authorTrust({ user: record?.user ?? record?.author }, trust) !== "hostile";

/** The login behind a record, for a printed line: header text in a body is never the identity. */
export function loginOf(record) {
  const login = (record?.user ?? record?.author)?.login;
  return isLogin(login) ? login : "an unknown account";
}

/** Divide live gate comments from trusted authors by whether their current text can be verified. `repo` (as for
 * verifiedRecords) is where they were read, for the REST route; left out, the origin's repository. */
export function gateComments(records, trust, matches, repo) {
  const candidates = records.filter((record) => trustedAuthor(record, trust) && matches(record.body ?? ""));
  const target = repo === undefined ? undefined : asRepo(repo);
  const comments = verifiedCommentText(candidates, trust, target?.host, target);
  const accepted = new Set(comments);
  return { comments, withheld: candidates.filter((record) => !accepted.has(record)) };
}

/** Read the GitHub issue list from stdin, rejecting damaged text and unverified records. */
export function readTrustedIssues() {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(0));
  const issues = JSON.parse(text);
  if (!Array.isArray(issues) || !issues.every((i) => i && (typeof i.body === "string" || i.body === null))) throw new Error("not a list");
  const trust = checkoutTrust();
  const outside = issues.find((issue) => !trustedText(issue, trust));
  if (outside) {
    const number = Number.isSafeInteger(outside.number) ? ` #${outside.number}` : "";
    throw new Error(`issue${number} has an unverified author or editor`);
  }
  return issues;
}
