// The owner's statement that only trusted accounts can write to the repository (#1232, decision 1232-1). Only a post's
// author or an account or app with write access can edit it, so when the statement holds, a trusted author's post has
// a trusted last editor too. It covers everyone who had write access while the posts being read were written and
// edited, not only today's writers. The trust helpers use it in two places only: when GitHub refuses the edit-history
// lookup the way Claude cloud sessions do (trust-live.mjs), and for a saved record with no edit history at all. Edit
// history that names an outside editor still wins, and every other failure keeps the hostile verdict.
// The statement is `[trust] writers_trusted = "<owner>/<name>"` in docs/profile.toml, read over REST from the
// repository's current default branch as a regular file, each run: no local file, ref or Git setting counts, and
// removing the line turns it off at once. It applies only on the host and repository the checkout's origin names,
// only when GitHub's repository response has that exact name and the expected owner, and the statement must name it.
// A record passes only with its own REST ID and the API URL of exactly that record. A comment also needs equal, real
// calendar created and updated times and, like an issue body, an issue never transferred from another repository,
// whose writers the statement doesn't cover. Comments need a complete list (as many as GitHub reports).
// The risk: nothing here can list who has write access (the collaborators API is refused in cloud sessions). If the
// owner gives write access to an account or app they don't trust, the statement is wrong and its edits count.
import { readIdentityProfile, repositorySlug } from "./identity-profile.mjs";
import { utf8Decoder } from "./trust-io.mjs";
import { HOST, ghApi, originRepo } from "./trust-live.mjs";

const PROFILE = "docs/profile.toml";
// Any of these on a saved record is edit history, which decides the verdict without the statement.
const EDIT_FIELDS = ["editor", "lastEditedBy", "lastEditedAt", "last_edited_at", "includesCreatedEdit"];
const AUTHOR_TYPES = new Set(["User", "Bot", "Organization"]);
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The edit record that stands in for a refused or missing edit history when the statement holds. */
export const writerEdit = (body) => ({ body, edited: null, writersTrusted: true });

/** A real UTC calendar time in GitHub's REST form, such as 2026-12-02T03:00:00Z (2026-02-30 fails). */
export function isRestTime(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)) return false;
  const time = new Date(value);
  return !Number.isNaN(time.getTime()) && time.toISOString() === value.replace("Z", ".000Z");
}

const apiRoot = (host) => (host === "github.com" ? "https://api.github.com/repos/" : `https://${host}/api/v3/repos/`);
const truth = (value) => {
  try {
    return typeof value === "function" ? value() === true : value === true;
  } catch {
    return false;
  }
};

/**
 * The statement's waiver for `slug` on `host`, as owned by `owner`, or undefined when an argument is invalid. Nothing
 * is read until a record needs it. `repository` is the REST repository response, when the caller already has it.
 */
export function writersWaiver({ host, slug, owner, repository, cwd = process.cwd() }) {
  const requested = repositorySlug(slug);
  if (!HOST.test(host ?? "") || !requested || typeof owner !== "string") return undefined;
  const api = (...args) => ghApi(host, args);
  let repo;
  let stated;
  const moved = new Map();
  const canonical = () => (repo === undefined ? (repo = readRepo()) : repo);
  function readRepo() {
    try {
      const origin = originRepo(cwd);
      if (origin?.host !== host || repositorySlug(origin.slug) !== requested) return null;
      const json = repository ?? JSON.parse(api(`repos/${slug}`));
      // A redirect to another name, another owner or no default branch gives no waiver.
      if (repositorySlug(json?.full_name) !== requested || json.owner?.login?.toLowerCase() !== owner.toLowerCase()) return null;
      return { name: requested, root: `${apiRoot(host)}${requested}/` };
    } catch {
      return null;
    }
  }
  function readStatement() {
    try {
      // No ref: GitHub serves the current default branch in this one request.
      const file = JSON.parse(api(`repos/${canonical().name}/contents/${PROFILE}`));
      // The contents API follows a symlink and returns its target's path: only the file itself counts.
      if (file?.type !== "file" || file.path !== PROFILE || file.encoding !== "base64" || typeof file.content !== "string" ||
          !Number.isSafeInteger(file.size) || file.size >= 1 << 20) return false;
      return readIdentityProfile(utf8Decoder().decode(Buffer.from(file.content, "base64")))?.writersTrusted === canonical().name;
    } catch {
      return false;
    }
  }
  function transferred(number) {
    if (!moved.has(number)) {
      let result = true; // Unknown history can't rule out edits made in another repository.
      try {
        const pages = JSON.parse(api("--paginate", "--slurp", `repos/${canonical().name}/issues/${number}/timeline?per_page=100`));
        if (Array.isArray(pages) && pages.every((page) => Array.isArray(page) && page.every((e) => isObject(e) && typeof e.event === "string"))) {
          result = pages.flat().some((e) => e.event === "transferred");
        }
      } catch {
        // result stays true
      }
      moved.set(number, result);
    }
    return moved.get(number);
  }
  // The API URL of exactly this record, and the issue a comment belongs to (null for a pull request's review comment).
  function identity(record) {
    const { root } = canonical();
    const n = record.number;
    if (Number.isSafeInteger(n)) {
      const pull = Boolean(record.head);
      if (record.url !== `${root}${pull ? "pulls" : "issues"}/${n}`) return undefined;
      return { body: true, issue: pull || record.pull_request ? null : n };
    }
    if (record.url === `${root}pulls/comments/${record.id}`) return { body: false, issue: null };
    if (record.url !== `${root}issues/comments/${record.id}`) return undefined;
    const parent = /^(\d+)$/.exec(String(record.issue_url ?? "").startsWith(`${root}issues/`) ? record.issue_url.slice(`${root}issues/`.length) : "");
    return parent ? { body: false, issue: Number(parent[1]) } : undefined;
  }
  return {
    /** The stand-in edit record for a trust.mjs item, or undefined when it doesn't qualify. */
    edit(item, { complete = false } = {}) {
      const record = item?.raw;
      if (!record || !Number.isSafeInteger(record.id) || typeof item.nodeId !== "string" || !item.nodeId ||
          !AUTHOR_TYPES.has(item.type) || EDIT_FIELDS.some((field) => Object.hasOwn(record, field)) || !canonical()) return undefined;
      const id = identity(record);
      if (!id) return undefined;
      if (!id.body && !(isRestTime(record.created_at) && record.updated_at === record.created_at && truth(complete))) return undefined;
      if (id.issue !== null && transferred(id.issue)) return undefined;
      return (stated ??= readStatement()) ? writerEdit(item.body) : undefined;
    },
  };
}
