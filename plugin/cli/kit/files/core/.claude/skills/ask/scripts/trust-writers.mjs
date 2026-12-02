// Part 1 of #1232 adds these checks. Part 2 wires them into the live issue-body waiver.
import { createHash } from "node:crypto";
import { readIdentityProfile, repositorySlug } from "./identity-profile.mjs";
import { utf8Decoder } from "./trust-io.mjs";

const PROFILE = "docs/profile.toml";
const MAX_PROFILE_BYTES = 1024 * 1024;
const WRAP_COLUMN = 60;
const HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?![\s\S])/i;
const TRUST_TABLE = /^[ \t]*\[[ \t]*(?:trust|"trust"|'trust')[ \t]*\][ \t]*(?:#[^\r\n]*)?$/;
const TRUST_FIELD = /^[ \t]*(writers_trusted|host|"writers_trusted"|"host"|'writers_trusted'|'host')[ \t]*=[ \t]*(["'])([A-Za-z0-9_./-]+)\2[ \t]*(?:#[^\r\n]*)?$/;
const BLANK = /^[ \t]*(?:#[^\r\n]*)?$/;

const own = (record, key) => record != null && Object.hasOwn(record, key) ? record[key] : undefined;
const normalizeRepo = (slug) => typeof slug === "string" && !/[^A-Za-z0-9_./-]/.test(slug) && repositorySlug(slug);
const normalizeHost = (host) => typeof host === "string" && host.length <= 253 && HOST.test(host) && host.split(".").every((label) => label.length <= 63) && host.toLowerCase();

/** Match a requested { slug, host } against a canonical full_name and the host supplied by the response transport. */
export function sameRepository(requested, response) {
  if ("redirected" in Object(response) && response.redirected !== false) return false;
  const slug = normalizeRepo(own(requested, "slug"));
  const host = normalizeHost(own(requested, "host"));
  return Boolean(slug && host && slug === normalizeRepo(own(response, "full_name")) && host === normalizeHost(own(response, "host")));
}

function profileBytes(contents) {
  const size = own(contents, "size");
  const content = own(contents, "content");
  if (!Number.isSafeInteger(size) || size <= 0 || size >= MAX_PROFILE_BYTES || typeof content !== "string") return null;
  const length = 4 * Math.ceil(size / 3);
  if (content.length > length + Math.ceil(length / WRAP_COLUMN)) return null;

  let encoded = content;
  if (content.includes("\n")) {
    const lines = (content.endsWith("\n") ? content.slice(0, -1) : content).split("\n");
    const last = lines.pop();
    if (last.length === 0 || last.length > WRAP_COLUMN || lines.some((line) => line.length !== WRAP_COLUMN)) return null;
    encoded = lines.join("") + last;
  }
  if (encoded.length !== length) return null;
  const bytes = Buffer.from(encoded, "base64");
  // A round trip rejects ignored characters, alternate alphabets, and noncanonical padding.
  return bytes.length === size && bytes.toString("base64") === encoded ? bytes : null;
}

/** Read the scoped opt-in using Contents and the Git tree entry from the same default-branch revision. */
export function writersStatement(contents, requested, treeEntry) {
  if (own(contents, "type") !== "file" || own(contents, "path") !== PROFILE || own(contents, "encoding") !== "base64") return false;
  // Contents can return a symlink's target as a file. The tree gives the mode at the requested path.
  const sha = own(treeEntry, "sha");
  if (own(treeEntry, "path") !== PROFILE || own(treeEntry, "type") !== "blob" || own(treeEntry, "mode") !== "100644" ||
      typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha) || sha !== own(contents, "sha")) return false;
  const bytes = profileBytes(contents);
  if (!bytes) return false;
  const blobId = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  if (blobId !== sha) return false;
  let text;
  try {
    text = utf8Decoder().decode(bytes);
  } catch {
    return false;
  }
  if (!readIdentityProfile(text)) return false;

  // The profile reader validates the whole document. Read the two fields from
  // the contiguous statement so a quoted array entry cannot act as a table.
  let scope;
  for (const line of text.split(/\r?\n/)) {
    if (TRUST_TABLE.test(line)) scope = {};
    else if (scope && !BLANK.test(line)) {
      const field = TRUST_FIELD.exec(line);
      if (!field) scope = undefined;
      else {
        const key = field[1].replace(/["']/g, "");
        scope[key] = field[3];
        if (sameRepository(requested, { full_name: own(scope, "writers_trusted"), host: own(scope, "host") })) return true;
      }
    }
  }
  return false;
}

// The exact two-field fixture captured in ecb280c7.
const CLOUD_REFUSAL = {
  message: "GitHub GraphQL is not available from Claude Code sessions; use the REST API (gh api repos/{owner}/{repo}/...). To open a pull request, where this session may: push the branch, then gh api repos/<owner>/<repo>/pulls -f title='<title>' -f head='<branch>' -f base='<base branch>' -f body='<text>' (a draft: add -F draft=true). For review threads, auto-merge, and draft/ready-for-review use the CCR routes on api.github.com: GET /repos/{owner}/{repo}/pulls/{n}/ccr/review_threads, POST /repos/{owner}/{repo}/pulls/{n}/ccr/comments/{comment_id}/resolve (or /unresolve), PUT or DELETE /repos/{owner}/{repo}/pulls/{n}/ccr/auto_merge, POST /repos/{owner}/{repo}/pulls/{n}/ccr/ready_for_review, POST /repos/{owner}/{repo}/pulls/{n}/ccr/convert_to_draft.",
  documentation_url: "https://docs.anthropic.com/en/docs/claude-code/github-actions",
};

/** Match the recorded refusal against the HTTP status and raw JSON text from the same response. */
export function isCloudRefusal(status, body) {
  if (status !== 403 || typeof body !== "string" || body.length > 8192) return false;
  try {
    const refusal = JSON.parse(body);
    if (own(refusal, "message") !== CLOUD_REFUSAL.message ||
        own(refusal, "documentation_url") !== CLOUD_REFUSAL.documentation_url || Object.keys(refusal).length !== 2) return false;
    // JSON.parse discards duplicate keys. The two string pairs account for exactly four JSON string tokens.
    return body.match(/"(?:[^"\\]|\\.)*"/g)?.length === 4;
  } catch {
    return false;
  }
}
