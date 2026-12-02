// Apply trust.mjs to GitHub records while retaining the metadata their callers need.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { commandFor } from "./command-for.mjs";
import { authorTrust, isLogin, recordTrust, trustFor, verifiedCommentText } from "./trust.mjs";
import { COMPLETE, githubSlug } from "./trust-live.mjs";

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

/** Trust for a repository response the caller already read, with the owner's writers statement for it (#1232). */
export function trustFromRepo(repository, cwd = process.cwd()) {
  return trustFor(repositoryOwner(repository), (process.env.GH_HOST || "github.com").toLowerCase(), repository.full_name, cwd, undefined, repository);
}

/** Trust for offline GitHub snapshots fetched for this checkout's origin. */
export function checkoutTrust(cwd = process.cwd()) {
  const how = commandFor("git", ["remote", "get-url", "origin"]);
  let owner;
  let slug;
  if (!how.why) {
    try {
      const url = execFileSync(how.file, how.args, { cwd, env: how.env, windowsVerbatimArguments: how.verbatim,
        encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      slug = githubSlug(url);
      const login = slug?.split("/")[0];
      if (isLogin(login) && login.toLowerCase() !== "ghost") owner = login;
    } catch {
      // Without an origin, only explicitly approved accounts can count.
    }
  }
  return trustFor(owner, "github.com", owner ? slug : undefined, cwd);
}

/** Read text only when trust.mjs accepts the author and any edits to this record. */
export const trustedText = (record, trust) => recordTrust(record, trust) !== "hostile";

/** Like trustedText, for a record fetched from the API just now: its node ID gets it checked against GitHub's edit data. */
export const verifiedText = (record, trust) => verifiedRecords([record], trust).has(record);

/** The records among these, fetched from the API just now, whose text GitHub's edit data confirms. */
export const verifiedRecords = (records, trust) => new Set(verifiedCommentText(records, trust));

/** An author check for metadata outside a post's editable text, such as a pull request's branch. */
export const trustedAuthor = (record, trust) => authorTrust({ user: record?.user ?? record?.author }, trust) !== "hostile";

/**
 * Mark a comment list fetched from the API with whether it is whole: `count` (a function, called only if the writers
 * statement is needed) returns the number of comments GitHub reports for the issue or pull request (#1232).
 */
export function markComplete(records, count) {
  records[COMPLETE] = () => records.length === count();
  return records;
}

/** Divide live gate comments from trusted authors by whether their current text can be verified. */
export function gateComments(records, trust, matches) {
  const candidates = records.filter((record) => trustedAuthor(record, trust) && matches(record.body ?? ""));
  const comments = verifiedCommentText(candidates, trust, undefined, records[COMPLETE]);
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
