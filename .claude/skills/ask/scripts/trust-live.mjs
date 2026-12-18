// The GitHub side of trust.mjs: which repository, the issue and its comments over REST, and the edit data over GraphQL.
// Where GitHub refuses GraphQL with HTTP 403 (a cloud session), the edit data falls back to REST (#1597), which can prove
// only that an issue comment or a pull request review comment is unedited: its live record has the candidate's node ID
// and body, and updated_at equal to created_at. Known gap: an edit in the same second as the post leaves the two equal,
// and REST can't show it; only an account with write access could do it, inside that second. Everything else stays hostile.
import { MAX_INPUT_BYTES, git, sh } from "./trust-io.mjs";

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
  json.comments = list(`repos/${slug}/issues/${n}/comments`);
  if (pull) {
    json.reviews = list(`${pull}/reviews`);
    json.reviewComments = list(`${pull}/comments`);
  }
  return json;
}

// REST identifies the original author. Only accept edit metadata for the exact body GraphQL returned with it.
const EDIT_QUERY = `query($ids: [ID!]!) {
  nodes(ids: $ids) { id ... on Comment { body lastEditedAt editor { login __typename } } }
}`;

// The node kinds REST can prove unedited, and the path of each one's record.
const REST_KINDS = { IC_: "issues/comments", PRRC_: "pulls/comments" };
const MAX_NODE_ID = 100;

// A msgpack unsigned integer at bytes[at], as [value, next], or null. Only exact safe integers count.
function readUint(bytes, at) {
  const tag = bytes[at];
  if (tag === undefined) return null;
  if (tag <= 0x7f) return [tag, at + 1];
  const size = { 0xcc: 1, 0xcd: 2, 0xce: 4, 0xcf: 8 }[tag];
  if (!size || at + 1 + size > bytes.length) return null;
  let value = 0n;
  for (let i = 1; i <= size; i += 1) value = (value << 8n) | BigInt(bytes[at + i]);
  return value <= BigInt(Number.MAX_SAFE_INTEGER) ? [Number(value), at + 1 + size] : null;
}

/** { kind, repoId, databaseId } for an IC_ or PRRC_ node ID: base64url msgpack of [0, repoId, databaseId]. Anything else is null. */
export function decodeCommentId(id) {
  if (typeof id !== "string" || id.length > MAX_NODE_ID) return null;
  const kind = Object.keys(REST_KINDS).find((prefix) => id.startsWith(prefix));
  const packed = kind && id.slice(kind.length);
  if (!packed) return null;
  const bytes = Buffer.from(packed, "base64url");
  // Only canonical base64url decodes back to the same text: a stray character, padding or loose bits can't slip by.
  if (bytes.toString("base64url") !== packed || bytes[0] !== 0x93 || bytes[1] !== 0x00) return null;
  const repo = readUint(bytes, 2);
  const comment = repo && readUint(bytes, repo[1]);
  if (!comment || comment[1] !== bytes.length || repo[0] < 1 || comment[0] < 1) return null;
  return { kind, repoId: repo[0], databaseId: comment[0] };
}

// gh's output for a call that failed, or "" when it printed none.
const outputOf = (error) => (error?.stdout ? String(error.stdout) : "");

// The one route that may fall back to REST. body-record.mjs reads a route that starts with it as "GraphQL refused".
const REFUSED = "GraphQL refused with HTTP 403";

/**
 * What a failed GraphQL call was, from what `gh api --include graphql` printed: REFUSED only for a 403 status line with
 * no `retry-after` and no `x-ratelimit-remaining: 0` header (a cloud seat's proxy, #2056, or GitHub's own refusal).
 * A 429, a rate-limited 403, a 5xx, another status or no status line at all is named, and never REFUSED.
 */
export function failedRoute(out) {
  const text = out.replaceAll("\r", "");
  const end = text.indexOf("\n\n");
  const [status = "", ...lines] = text.slice(0, end < 0 ? text.length : end).split("\n");
  const [protocol, code] = status.split(" ");
  if (!protocol?.startsWith("HTTP/") || !/^\d{3}$/.test(code ?? "")) return "GraphQL failed with no HTTP status (a cut connection, a timeout or gh itself)";
  const headers = lines.map((line) => [line.slice(0, line.indexOf(":")).trim().toLowerCase(), line.slice(line.indexOf(":") + 1).trim()]);
  const limited = headers.some(([name, value]) => name === "retry-after" || (name === "x-ratelimit-remaining" && value === "0"));
  if (code === "429" || (code === "403" && limited)) return `GraphQL answered HTTP ${code} with a rate limit`;
  if (code === "403") return REFUSED;
  return code.startsWith("5") ? `GraphQL answered HTTP ${code}, a server error` : `GraphQL answered HTTP ${code}`;
}

// Asks GraphQL again with headers, so a failure can be told apart: see failedRoute.
function probeRoute(host, input) {
  let out;
  try {
    out = ghApi(host, ["--include", "graphql", "--input", "-"], { input });
  } catch (error) {
    out = outputOf(error);
  }
  return failedRoute(out);
}

// The ID of the target repository, read live, or null.
function liveRepoId(repo) {
  try {
    const id = Number(ghApi(repo.host, [`repos/${repo.slug}`, "--jq", ".id"]).trim());
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  } catch {
    return null; // No repository ID: nothing can be proved, so every item stays hostile.
  }
}

/** Edit data for a candidate comment REST proves unedited, read live in this process, or null. */
function restUnedited(repo, repoId, id, expected) {
  const decoded = decodeCommentId(id);
  if (!decoded || decoded.repoId !== repoId || typeof expected !== "string") return null;
  let record;
  try {
    record = JSON.parse(ghApi(repo.host, [`repos/${repo.slug}/${REST_KINDS[decoded.kind]}/${decoded.databaseId}`]));
  } catch {
    return null; // A failed or unreadable read proves nothing.
  }
  if (!isObject(record) || record.node_id !== id || record.body !== expected) return null;
  const { created_at: created, updated_at: updated } = record;
  if (typeof created !== "string" || !created || created !== updated) return null;
  return { body: expected, edited: false, lastEditedAt: null, editor: null, viaRest: true };
}

const NONE = "no edit check ran";
let route = NONE;
/** The route the last fetchEdits call took, for a "can't verify" message. */
export const editRoute = () => route;
/** True when the last fetchEdits call got no edit data from GraphQL itself, so a hostile verdict it left is undecided. */
export const graphqlFailed = () => route !== "GraphQL" && route !== NONE;
const VIA_REST = `${REFUSED}, then REST, which proves only unedited comments`;
const FALLBACK = "Fallback: run it on a trusted runner where GraphQL answers (a machine with gh signed in), or again once a rate limit resets.";

/** One line for a check the last fetchEdits call (or the route `why` read from one) left undecided (#2056): what didn't
 * decide, the route and why, and the fallback. */
export const undecided = (what, why = route) => `Not decided: ${what}, because ${why}. ${FALLBACK}`;

/**
 * Edit metadata for the nodes in candidates (node ID to the body REST returned, or undefined when no body is read), only
 * where GraphQL returns that body. A batch GraphQL refuses with HTTP 403 falls back to REST in `repo` (by default the
 * target repository from the origin or GH_HOST), only on the same host. A caller that was given its repository passes
 * it: a cloud seat's origin is often a local git proxy, which names no repository on the host (#2056).
 */
export function fetchEdits(host, candidates, repo) {
  const ids = [...candidates.keys()];
  const edits = new Map();
  let target;
  let repoId;
  route = "GraphQL";
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100);
    const input = JSON.stringify({ query: EDIT_QUERY, variables: { ids: batch } });
    let raw;
    try {
      raw = ghApi(host, ["graphql", "--input", "-"], { input });
    } catch (error) {
      if (error.code === "ENOBUFS" || error.code === "ERR_ENCODING_INVALID_ENCODED_DATA") throw error;
      // Without verified metadata the affected items keep the hostile verdict, unless REST proves one unedited.
      const failed = probeRoute(host, input);
      if (failed !== REFUSED) {
        route = `${failed}, so no REST fallback ran`;
        continue;
      }
      route = `${REFUSED}, and no target repository on this host for REST`;
      target ??= repo ?? targetRepo();
      if (target?.host !== host) continue;
      route = VIA_REST;
      if (repoId === undefined) repoId = liveRepoId(target);
      for (const id of repoId ? batch : []) {
        const edit = restUnedited(target, repoId, id, candidates.get(id));
        if (edit) edits.set(id, edit);
      }
      continue;
    }
    const { data, errors } = JSON.parse(raw);
    if (Array.isArray(errors) && errors.length) {
      route = "GraphQL answered with errors, so no REST fallback ran";
      continue;
    }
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
