// The owner's statement that only trusted accounts can write to the repository (#1232). Only a post's author or an
// account or app with write access can edit it, so when that statement holds, a post by a trusted author has a trusted
// last editor too, whatever its edit history says. The trust helpers use it only when GitHub refuses the edit-history
// lookup (GraphQL), as Claude cloud sessions do, and only where the history is missing: an edit history that names an
// outside editor still wins.
// Off unless docs/profile.toml, as committed on the default branch (origin/HEAD), says
// `[trust] writers_trusted = "<owner>/<name>"` for the repository being read, and this checkout's origin is that
// repository. A pull request or a local edit can't turn it on, and a copied profile names another repository.
// The risk: nothing here can list who has write access (the collaborators API is refused in cloud sessions). If the
// owner later gives write access to an account or app they don't trust, the statement is wrong and its edits count.
import { readIdentityProfile, repositorySlug } from "./identity-profile.mjs";
import { git } from "./trust-io.mjs";
import { originRepo } from "./trust-live.mjs";

/** True when the default branch's profile states that every writer to `slug` is trusted, and the checkout is `slug`. */
export function writersTrusted(slug, cwd = process.cwd()) {
  const target = repositorySlug(slug);
  if (!target || repositorySlug(originRepo(cwd)?.slug) !== target) return false;
  try {
    return readIdentityProfile(git(cwd, "show", "refs/remotes/origin/HEAD:docs/profile.toml"))?.writersTrusted === target;
  } catch {
    return false; // No default branch ref, no committed profile or no Git: the statement is off.
  }
}

/** The edit record that stands in for a refused or missing edit history when the statement holds. */
export const writerEdit = (body) => ({ body, edited: null, writersTrusted: true });
