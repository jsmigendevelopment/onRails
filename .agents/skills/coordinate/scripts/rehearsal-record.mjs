// The release rehearsal record (#2417). Before the version bump, an agent that wrote none of the release rehearses the
// frozen candidate commit and writes docs/rehearsals/<version>.json: the candidate's SHA, the tarball's npm integrity
// and one row per host and case. pr-rules.mjs refuses a release bump unless its description links the record for the
// exact commit main is at; cli/scripts/release-digest.mjs stops `npm publish` when the tarball differs from the
// rehearsed one. RELEASING.md has the steps. A record is data from a pull request: every field is checked, none runs.
import { gh } from "./agent-files.mjs";
import { newVersion } from "./changelog-fragments.mjs";

export const REHEARSAL_DIR = "docs/rehearsals";
/** The hosts every case runs in. */
export const HOSTS = ["claude-code", "codex"];
const SHA = /^[0-9a-f]{40}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const INTEGRITY = /^sha512-[A-Za-z0-9+/]{86}==$/;
const SKILL_DIGEST = /^sha256:[0-9a-f]{64}$/;
// `Rehearsal: docs/rehearsals/0.8.3.json`, on a line of its own in the bump's description.
const LINK = /^Rehearsal:\s*(docs\/rehearsals\/(\d+\.\d+\.\d+)\.json)\s*$/m;

/** The record's path for a version. */
export const recordPath = (version) => `${REHEARSAL_DIR}/${version}.json`;

/** The cases every host runs: clean installs from npm and from the host's plugin, upgrades from the two versions
 * before, and one issue through the loop with a planted failing check. */
export function requiredCases(upgradesFrom) {
  return ["clean-npm", "clean-plugin", ...upgradesFrom.map((v) => `upgrade-from-${v}`), "loop-planted-failure"];
}

const text = (value) => typeof value === "string" && value.trim() !== "";

/** Each problem with one row, as "row <i>: why". */
function rowProblems(row, i) {
  const at = `row ${i + 1}`;
  if (!row || typeof row !== "object" || Array.isArray(row)) return [`${at}: not an object`];
  const problems = [];
  if (!HOSTS.includes(row.host)) problems.push(`${at}: host "${row.host}" isn't one of ${HOSTS.join(", ")}`);
  if (!text(row.case)) problems.push(`${at}: no case`);
  for (const field of ["installed_source", "project_pin"]) if (!text(row[field])) problems.push(`${at}: no ${field}`);
  if (!SKILL_DIGEST.test(row.skill_digest ?? "")) problems.push(`${at}: skill_digest must be sha256:<64 hex>, the digest of the skills the host loaded`);
  if (row.result !== "pass") problems.push(`${at}: result is "${row.result}", not "pass"`);
  return problems;
}

/** Every reason the record isn't a complete rehearsal of `version`. Empty when it is. AC-2: one row per host and
 * case, each with the skill digest the host loaded. */
export function recordProblems(record, { version } = {}) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return ["the record isn't a JSON object"];
  const problems = [];
  if (!SEMVER.test(record.version ?? "")) problems.push(`version "${record.version}" isn't like 0.8.3`);
  else if (version !== undefined && record.version !== version) problems.push(`the record is for ${record.version}, not ${version}`);
  if (!SHA.test(record.candidate_sha ?? "")) problems.push("candidate_sha must be the full 40-character commit SHA");
  if (!text(record.rehearsed_by)) problems.push("rehearsed_by is empty: name the agent that rehearsed (one that wrote none of the release)");
  if (!INTEGRITY.test(record.tarball_integrity ?? "")) problems.push("tarball_integrity must be the sha512 integrity `npm pack --json` printed");
  const from = record.upgrades_from;
  if (!Array.isArray(from) || from.length !== 2 || !from.every((v) => SEMVER.test(v ?? "")) || from[0] === from[1]) {
    problems.push("upgrades_from must list the two versions before this one");
  }
  if (!Array.isArray(record.rows)) return [...problems, "rows must be a list"];
  record.rows.forEach((row, i) => problems.push(...rowProblems(row, i)));
  if (problems.length) return problems;
  const cases = requiredCases(from);
  const count = new Map();
  for (const { host, case: name } of record.rows) count.set(`${host} / ${name}`, (count.get(`${host} / ${name}`) ?? 0) + 1);
  for (const host of HOSTS) {
    for (const name of cases) {
      const n = count.get(`${host} / ${name}`) ?? 0;
      if (n !== 1) problems.push(`${n ? `${n} rows` : "no row"} for ${host} / ${name}: each host and case has exactly one`);
    }
  }
  for (const key of count.keys()) {
    if (!cases.includes(key.split(" / ")[1])) problems.push(`${key} isn't a rehearsal case (${cases.join(", ")})`);
  }
  return problems;
}

/** The record path a release bump's description links, or undefined. */
export const linkedPath = (body) => LINK.exec(body ?? "")?.[1];

/**
 * AC-1: every reason a release bump to `version` can't merge, given its description, the commit its base branch is at
 * now (`candidate`) and `read(path)`, which returns the file's text at the bump's head or undefined when it has none.
 * The record must be the version's own, for the exact candidate SHA: a record for an older commit is refused.
 */
export function bumpProblems({ body, version, candidate, read }) {
  const want = recordPath(version ?? "<version>");
  const path = linkedPath(body);
  if (!path) return [`The release bump needs a \`Rehearsal: ${want}\` line linking the rehearsal of the frozen candidate (RELEASING.md).`];
  if (path !== want) return [`The description links ${path}, but the bump is to ${version}: link ${want}.`];
  const raw = read(path);
  if (raw === undefined) return [`${path} isn't in the pull request: commit the rehearsal record with the bump.`];
  let record;
  try {
    record = JSON.parse(raw);
  } catch {
    return [`${path} isn't JSON.`];
  }
  const problems = recordProblems(record, { version }).map((why) => `${path}: ${why}.`);
  if (record?.candidate_sha && record.candidate_sha !== candidate) {
    problems.push(`${path} rehearsed ${record.candidate_sha}, but main is at ${candidate}. Rehearse the exact candidate again.`);
  }
  return problems;
}

// A record is a few kilobytes; anything near this is not one.
const CAP = 256 * 1024;

/** The file's text at `head`, from GitHub, or undefined when the head has no such file. Throws on any other error. */
function readAt(repo, head, path) {
  let file;
  try {
    file = JSON.parse(gh(`repos/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${head}`));
  } catch (error) {
    if (/HTTP 404/.test(String(error.stderr ?? error.message))) return undefined;
    throw error;
  }
  if (file.type !== "file" || file.encoding !== "base64" || typeof file.content !== "string" || file.size > CAP) {
    throw new Error(`GitHub didn't send ${path} as a plain file under ${CAP} bytes`);
  }
  return Buffer.from(file.content, "base64").toString("utf8");
}

/** bumpProblems for a release bump pull request, read from GitHub: the candidate is the commit its base branch is at
 * now. Throws when GitHub can't say, so the caller fails closed. */
export function pullRehearsalProblems({ repo, head, pull, body, files }) {
  const branch = pull.base?.ref ?? "main";
  const candidate = JSON.parse(gh(`repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`)).object?.sha;
  if (!SHA.test(candidate ?? "")) throw new Error(`GitHub gave no commit for ${branch}`);
  return bumpProblems({ body, version: newVersion(files), candidate, read: (path) => readAt(repo, head, path) });
}
