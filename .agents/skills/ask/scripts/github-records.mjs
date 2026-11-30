// Apply trust.mjs to GitHub records while retaining the metadata their callers need.
import { execFileSync } from "node:child_process";
import { commandFor } from "./command-for.mjs";
import { approvedAccounts, classify, isLogin } from "./trust.mjs";

/** Trust for live API results. The repository response supplies the owner, never the record. */
export function repoTrust(repo, gh, cwd = process.cwd()) {
  return trustFromRepo(JSON.parse(gh(`repos/${repo}`)), cwd);
}

/** The owner login of a repository fetched from GitHub. */
export function repositoryOwner(repository) {
  const owner = repository.owner?.login;
  if (!isLogin(owner) || owner.endsWith("[bot]") || owner === "ghost") {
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
      owner = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+)\/[\w.-]+\/?$/.exec(url)?.[1];
    } catch {
      // Without an origin, only explicitly approved accounts can count.
    }
  }
  return { owner, accounts: approvedAccounts(process.env, cwd) };
}

/** A record's original author may supply data. Agent output counts as data for the scripts. */
export function trustedAuthor(record, trust) {
  const author = record?.user ?? record?.author;
  const type = author?.is_bot === true ? "Bot" : author?.type ?? author?.__typename;
  return classify(author?.login, trust, type) !== "hostile";
}

/** A check must stop if it cannot inspect all issues in the GitHub list. */
export function requireTrustedIssues(issues) {
  const trust = checkoutTrust();
  const outside = issues.find((issue) => !trustedAuthor(issue, trust));
  if (outside) {
    const number = Number.isSafeInteger(outside.number) ? ` #${outside.number}` : "";
    throw new Error(`issue${number} was opened by an unapproved account`);
  }
}
