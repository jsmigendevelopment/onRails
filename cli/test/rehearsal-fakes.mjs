// The fixture for the release rehearsal record (#2417): a complete record, and the GitHub answers pr-rules.mjs reads for
// a release bump (main's commit and the record at the head). pr-rules-fakes.mjs's fake head is "d" x 40.
import { createHash } from "node:crypto";

export const CANDIDATE = "a".repeat(40);
export const integrity = (text) => `sha512-${createHash("sha512").update(text).digest("base64")}`;
export const TARBALL = integrity("the rehearsed tarball");
const digest = (text) => `sha256:${createHash("sha256").update(text).digest("hex")}`;

/** The two versions before `version` in its minor line, as the record lists them. */
function before(version) {
  const [a, b, c] = version.split(".").map(Number);
  return [`${a}.${b}.${c - 1}`, `${a}.${b}.${c - 2}`];
}

/** A complete rehearsal record of `version` (at least x.y.2), with `change` applied. */
export function record(change = {}, version = "0.8.3") {
  const upgrades = before(version);
  const cases = ["clean-npm", "clean-plugin", ...upgrades.map((v) => `upgrade-from-${v}`), "loop-planted-failure"];
  const rows = ["claude-code", "codex"].flatMap((host) => cases.map((name) => ({
    host, case: name, installed_source: name === "clean-npm" ? `npm onrails-${version}.tgz` : `${host} plugin @ ${CANDIDATE.slice(0, 7)}`,
    skill_digest: digest(`${host} skills`), project_pin: version, result: "pass",
  })));
  return { version, candidate_sha: CANDIDATE, rehearsed_by: "reviewer session", tarball_integrity: TARBALL, upgrades_from: upgrades, rows, ...change };
}

const contents = (value) => ({ type: "file", encoding: "base64", size: 100, content: Buffer.from(JSON.stringify(value)).toString("base64") });

/** The fake gh answers for a bump to `version`: main at `tip`, and `value` as the record at the head. */
export const rehearsalApi = (version, { tip = CANDIDATE, value = record({}, version) } = {}) => ({
  "repos/acme/app/git/ref/heads/main": { object: { sha: tip } },
  [`repos/acme/app/contents/docs/rehearsals/${version}.json?ref=${"d".repeat(40)}`]: contents(value),
});

/** The description line that links the record. */
export const rehearsalLine = (version) => `Rehearsal: docs/rehearsals/${version}.json`;
