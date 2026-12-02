// The GitHub side of trust.mjs: which repository, the issue and its comments over REST, and the edit data over GraphQL.
// Claude cloud sessions refuse GraphQL; trust-writers.mjs says when a refused lookup may still pass (#1232).
import { MAX_INPUT_BYTES, git, sh, utf8Decoder } from "./trust-io.mjs";

const isObject = (item) => item !== null && typeof item === "object" && !Array.isArray(item);

/** GitHub owner/repo from a Git remote URL, or null. */
export function githubSlug(remote) {
  const host = /^(?:http:\/\/github\.com\/|https:\/\/(?:[^\s/@?#\\]+@)?github\.com\/|git:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@(?:github\.com(?::22)?|ssh\.github\.com:443)\/)/i;
  if (!host.test(remote)) return null;
  const slug = remote.replace(host, "").replace(/\/$/, "").replace(/\.git$/i, "");
  return /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(slug) ? slug : null;
}

export const HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/i;
const SLUG = /^[a-z0-9-]+\/[a-z0-9._-]+$/i;

export function originRepo(cwd) {
  try {
    const remote = git(cwd, "remote", "get-url", "origin");
    const match = /^(?:(?:https?|git|ssh):\/\/(?:[^/\s@]+@)?([^/:]+)\/|(?:git@)?([^/:]+):)([^/]+\/[^/]+?)(?:\.git)?$/i.exec(remote);
    if (match) {
      const [, urlHost, sshHost, slug] = match;
      const host = urlHost ?? sshHost;
      if (HOST.test(host) && SLUG.test(slug)) return { host: host.toLowerCase(), slug };
    }
  } catch {
    // An explicit repository can still be used without an origin.
  }
  return null;
}

// Implicit discovery is limited to github.com. An explicit repo or GH_HOST allows other hosts.
export function targetRepo(repo) {
  const origin = originRepo();
  const ghHost = process.env.GH_HOST;
  if (repo === undefined && !ghHost && origin?.host !== "github.com") return null;
  const parts = repo?.split("/");
  const host = (parts?.length === 3 ? parts.shift() : ghHost || origin?.host || "github.com").toLowerCase();
  const slug = parts?.join("/") ?? origin?.slug;
  return HOST.test(host) && SLUG.test(slug ?? "") ? { host, slug } : null;
}

export const ghApi = (host, args, opts) => sh("gh", ["api", ...args, "--hostname", host], opts);

/** Set on fetchIssue's result: true when every comment list is as long as the count GitHub reports (#1232). */
export const COMPLETE = Symbol("complete");

// An issue or pull request with its comments and reviews, over REST (gh api), one item per line for the lists.
export function fetchIssue({ host, slug }, n) {
  let total = 0;
  const countBytes = (size) => {
    total += size;
    if (total > MAX_INPUT_BYTES) throw new Error("input too large");
  };
  const api = (...args) => ghApi(host, args, { countBytes });
  const list = (path) => api("--paginate", path, "--jq", ".[]").split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
  const issue = JSON.parse(api(`repos/${slug}/issues/${n}`));
  if (!isObject(issue)) throw new Error("invalid issue");
  const pull = issue.pull_request && `repos/${slug}/pulls/${n}`;
  // Use the pull request's own ID for GraphQL edit metadata.
  const json = pull ? JSON.parse(api(pull)) : issue;
  if (!isObject(json)) throw new Error("invalid pull request");
  const [commentCount, reviewCount] = [issue.comments, json.review_comments];
  json.comments = list(`repos/${slug}/issues/${n}/comments`);
  if (pull) {
    json.reviews = list(`${pull}/reviews`);
    json.reviewComments = list(`${pull}/comments`);
  }
  json[COMPLETE] = json.comments.length === commentCount && (!pull || json.reviewComments.length === reviewCount);
  return json;
}

const REFUSAL = "GitHub GraphQL is not available from Claude Code sessions";

/** True only for the refusal a Claude cloud session's proxy sends for GraphQL: its JSON message, on gh's stdout. */
export function isCloudRefusal(error) {
  try {
    const out = error?.stdout;
    const message = JSON.parse(typeof out === "string" ? out : utf8Decoder().decode(out)).message;
    return typeof message === "string" && message.startsWith(REFUSAL);
  } catch {
    return false;
  }
}

// REST identifies the original author. Only accept edit metadata for the exact body GraphQL returned with it.
const EDIT_QUERY = `query($ids: [ID!]!) {
  nodes(ids: $ids) { id ... on Comment { body lastEditedAt editor { login __typename } } }
}`;

/**
 * Edit metadata for the nodes in candidates (node ID to the body REST returned, or undefined when no body is read), only where GraphQL returns that body.
 * `onRefused(id)`, when given, makes the edit record (or undefined) for each node in a batch the cloud refusal stopped (#1232).
 * Every other failure, and a response with errors, keeps the hostile verdict for its batch.
 */
export function fetchEdits(host, candidates, onRefused) {
  const ids = [...candidates.keys()];
  const edits = new Map();
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100);
    const input = JSON.stringify({ query: EDIT_QUERY, variables: { ids: batch } });
    let raw;
    try {
      raw = ghApi(host, ["graphql", "--input", "-"], { input });
    } catch (error) {
      if (error.code === "ENOBUFS" || error.code === "ERR_ENCODING_INVALID_ENCODED_DATA") throw error;
      // Without verified metadata the affected items keep the hostile verdict, unless the cloud refusal and onRefused vouch.
      for (const id of onRefused && isCloudRefusal(error) ? batch : []) {
        const edit = onRefused(id);
        if (edit) edits.set(id, edit);
      }
      continue;
    }
    const { data, errors } = JSON.parse(raw);
    if (Array.isArray(errors) && errors.length) continue;
    if (!Array.isArray(data?.nodes)) throw new Error("invalid edit response");
    for (const node of data.nodes) {
      if (!node || typeof node.body !== "string") continue;
      if (!node.body.isWellFormed()) throw new Error("invalid edit body");
      const expected = candidates.get(node.id);
      if (!candidates.has(node.id) || (expected !== undefined && expected !== node.body) || node.lastEditedAt === undefined || node.editor === undefined) continue;
      edits.set(node.id, { body: node.body, edited: node.lastEditedAt !== null || node.editor !== null, lastEditedAt: node.lastEditedAt, editor: node.editor });
    }
  }
  return edits;
}
