// The owner's statement that only trusted accounts can write to the repository (#1232, decision 1232-1). Only a post's
// author or an account or app with write access can edit it, so when the statement holds, a trusted author's post has
// a trusted last editor too. The trust helpers use it in two places only: when GitHub refuses the edit-history lookup
// the way Claude cloud sessions do (trust-live.mjs), and for a saved record with no edit history at all. Edit history
// that names an outside editor still wins, and every other failure keeps the hostile verdict.
// The statement is `[trust] writers_trusted = "<owner>/<name>"` in docs/profile.toml, read over REST from the
// repository's default branch as a regular file, each run: no local checkout, ref or Git setting counts, and removing
// the line on the default branch turns it off at once. It must name the repository's canonical name on that host.
// A record passes only with its full REST identity inside that repository. A comment also needs equal, well-formed
// created and updated times; an issue body must never have been transferred from another repository, whose writers the
// statement doesn't cover.
// The risk: nothing here can list who has write access (the collaborators API is refused in cloud sessions). If the
// owner later gives write access to an account or app they don't trust, the statement is wrong and its edits count.
import { readIdentityProfile, repositorySlug } from "./identity-profile.mjs";
import { utf8Decoder } from "./trust-io.mjs";
import { HOST, ghApi } from "./trust-live.mjs";

const PROFILE = "docs/profile.toml";
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
// Any of these on a saved record is edit history, which decides the verdict without the statement.
const EDIT_FIELDS = ["editor", "lastEditedBy", "lastEditedAt", "last_edited_at", "includesCreatedEdit"];
const AUTHOR_TYPES = new Set(["User", "Bot", "Organization"]);

/** The edit record that stands in for a refused or missing edit history when the statement holds. */
export const writerEdit = (body) => ({ body, edited: null, writersTrusted: true });

const apiRoot = (host) => (host === "github.com" ? "https://api.github.com/repos/" : `https://${host}/api/v3/repos/`);

/**
 * The statement's waiver for the repository `slug` on `host`, or undefined when either is invalid. Nothing is read
 * until a record needs it. `repository` is the REST repository response, when the caller already has it.
 */
export function writersWaiver(host, slug, repository) {
  if (!HOST.test(host ?? "") || !repositorySlug(slug)) return undefined;
  const api = (...args) => ghApi(host, args);
  let repo;
  let stated;
  const moved = new Map();
  const canonical = () => (repo ??= readRepo());
  function readRepo() {
    try {
      const json = repository ?? JSON.parse(api(`repos/${slug}`));
      const name = repositorySlug(json?.full_name);
      return name && typeof json.default_branch === "string" && json.default_branch ? { name, branch: json.default_branch } : null;
    } catch {
      return null;
    }
  }
  function readStatement() {
    const at = canonical();
    if (!at) return false;
    try {
      const file = JSON.parse(api(`repos/${at.name}/contents/${PROFILE}?ref=${encodeURIComponent(at.branch)}`));
      // A symlink is followed by the contents API, so its target's path comes back: only the file itself counts.
      if (file?.type !== "file" || file.path !== PROFILE || file.encoding !== "base64" || typeof file.content !== "string" ||
          !Number.isSafeInteger(file.size) || file.size >= 1 << 20) return false;
      return readIdentityProfile(utf8Decoder().decode(Buffer.from(file.content, "base64")))?.writersTrusted === at.name;
    } catch {
      return false;
    }
  }
  function transferred(number) {
    if (!moved.has(number)) {
      try {
        const events = api("--paginate", `repos/${canonical().name}/issues/${number}/timeline?per_page=100`, "--jq", ".[].event");
        moved.set(number, events.split("\n").includes("transferred"));
      } catch {
        moved.set(number, true); // Unknown history can't rule out edits made in another repository.
      }
    }
    return moved.get(number);
  }
  const inRepo = (url) => typeof url === "string" && url.toLowerCase().startsWith(`${apiRoot(host)}${canonical().name}/`);
  return {
    /** The stand-in edit record for a trust.mjs item, or undefined when it doesn't qualify. */
    edit(item, { complete = true } = {}) {
      const record = item?.raw;
      if (!complete || !record || !Number.isSafeInteger(item.id) || typeof item.nodeId !== "string" || !item.nodeId ||
          !AUTHOR_TYPES.has(item.type) || EDIT_FIELDS.some((field) => Object.hasOwn(record, field)) || !canonical()) return undefined;
      if (!inRepo(record.url ?? record.pull_request_url)) return undefined;
      if (Number.isSafeInteger(record.number)) {
        if (!(record.pull_request || record.head) && transferred(record.number)) return undefined;
      } else if (!(ISO.test(record.created_at ?? "") && record.updated_at === record.created_at)) return undefined;
      return (stated ??= readStatement()) ? writerEdit(item.body) : undefined;
    },
  };
}
