// #2417: an independent rehearsal of the frozen release candidate. The bump pull request must link the record for the
// exact candidate SHA (pr-rules.mjs), the record has one row per host and case with the skill digest the host loaded,
// and `npm publish` stops when the tarball differs from the rehearsed one (release-digest.mjs, prepublishOnly).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { check, publishProblems } from "../scripts/release-digest.mjs";
import { bumpProblems, recordProblems } from "../../.agents/skills/coordinate/scripts/rehearsal-record.mjs";
import { put, tmp, unixOnly } from "./helpers.mjs";
import { patchedFile, rules } from "./pr-rules-fakes.mjs";
import { CANDIDATE, TARBALL, integrity, record, rehearsalApi, rehearsalLine } from "./rehearsal-fakes.mjs";

const OLDER = "b".repeat(40);
const PATH = "docs/rehearsals/0.8.3.json";
const LINKED = `Bumps to 0.8.3.\n\n${rehearsalLine("0.8.3")}\n`;
const bump = (over = {}) => bumpProblems({ body: LINKED, version: "0.8.3", candidate: CANDIDATE, read: () => JSON.stringify(record()), ...over });

test("AC-2417-1: WHEN a release bump links no rehearsal record THEN it is refused", () => {
  assert.match(bump({ body: "Bumps to 0.8.3." }).join("\n"), /needs a `Rehearsal: docs\/rehearsals\/0\.8\.3\.json` line/);
  assert.match(bump({ read: () => undefined }).join("\n"), /isn't in the pull request/);
  assert.match(bump({ body: "Rehearsal: docs/rehearsals/0.8.2.json" }).join("\n"), /but the bump is to 0\.8\.3/);
});

test("AC-2417-1: WHEN the linked record is for an older SHA than the candidate THEN it is refused; the exact SHA passes", () => {
  assert.deepEqual(bump(), []);
  const older = bump({ read: () => JSON.stringify(record({ candidate_sha: OLDER })) });
  assert.deepEqual(older, [`${PATH} rehearsed ${OLDER}, but main is at ${CANDIDATE}. Rehearse the exact candidate again.`]);
});

const bumpFiles = [
  patchedFile("cli/package.json", ['-  "version": "0.8.2",', '+  "version": "0.8.3",']),
  patchedFile(PATH, ["+{}"], { status: "added" }),
];
const prRules = ({ body = `${LINKED}\nCloses #5`, tip = CANDIDATE } = {}) => rules({ body, files: bumpFiles, api: rehearsalApi("0.8.3", { tip }) });

test("AC-2417-1: WHEN pr-rules.mjs checks a release bump THEN it passes only with the record for the commit main is at", unixOnly, () => {
  const exact = prRules();
  assert.equal(exact.status, 0, exact.stderr);
  const older = prRules({ tip: OLDER });
  assert.equal(older.status, 1, older.stdout);
  assert.match(older.stderr, /rehearsed a{40}, but main is at b{40}/);
  const unlinked = prRules({ body: "Closes #5" });
  assert.equal(unlinked.status, 1, unlinked.stdout);
  assert.match(unlinked.stderr, /needs a `Rehearsal:/);
});

test("AC-2417-1: WHEN GitHub can't say which commit main is at THEN the release bump can't pass", unixOnly, () => {
  const r = rules({ body: `${LINKED}\nCloses #5`, files: bumpFiles, api: { "repos/acme/app/git/ref/heads/main": { ghError: "gh: Server Error (HTTP 502)" } } });
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stderr, /Couldn't read #9's rehearsal record or main's commit/);
});

test("AC-2417-2: WHEN the record lacks a host-by-case row THEN it is refused", () => {
  assert.deepEqual(recordProblems(record(), { version: "0.8.3" }), []);
  const rows = record().rows.filter((r) => !(r.host === "codex" && r.case === "loop-planted-failure"));
  assert.deepEqual(recordProblems(record({ rows })), ["no row for codex / loop-planted-failure: each host and case has exactly one"]);
  const twice = record().rows.concat(record().rows[0]);
  assert.deepEqual(recordProblems(record({ rows: twice })), ["2 rows for claude-code / clean-npm: each host and case has exactly one"]);
  const extra = record().rows.concat({ ...record().rows[0], case: "upgrade-from-0.7.9" });
  assert.deepEqual(recordProblems(record({ rows: extra })), ["claude-code / upgrade-from-0.7.9 isn't a rehearsal case (clean-npm, clean-plugin, upgrade-from-0.8.2, upgrade-from-0.8.1, loop-planted-failure)"]);
});

test("AC-2417-2: WHEN a row has no observed skill digest THEN the record is refused", () => {
  const rows = record().rows.map((r, i) => (i === 3 ? { ...r, skill_digest: undefined } : r));
  assert.deepEqual(recordProblems(record({ rows })), ["row 4: skill_digest must be sha256:<64 hex>, the digest of the skills the host loaded"]);
  const failed = record().rows.map((r, i) => (i === 0 ? { ...r, result: "fail" } : r));
  assert.deepEqual(recordProblems(record({ rows: failed })), ['row 1: result is "fail", not "pass"']);
});

/** A repo root holding cli/package.json at 0.8.3 and, unless `raw` is undefined, the record's text. */
function root(raw) {
  const dir = tmp("onrails-digest-");
  put(dir, "cli/package.json", '{\n  "version": "0.8.3"\n}\n');
  if (raw !== undefined) put(dir, PATH, raw);
  return dir;
}
const quiet = (fn) => {
  const [log, error] = [console.log, console.error];
  console.log = console.error = () => {};
  try {
    return fn();
  } finally {
    [console.log, console.error] = [log, error];
  }
};

test("AC-2417-3: WHEN the tarball's digest differs from the rehearsed one THEN publishing stops", () => {
  const dir = root(JSON.stringify(record()));
  assert.equal(quiet(() => check({ root: dir, packer: () => TARBALL })), 0, "the rehearsed tarball publishes");
  assert.equal(quiet(() => check({ root: dir, packer: () => integrity("a different tarball") })), 1, "a different tarball stops");
  assert.match(publishProblems({ version: "0.8.3", raw: JSON.stringify(record()), integrity: integrity("x") })[0], /differs from the rehearsed .* Publishing stops: never retag/);
  assert.equal(quiet(() => check({ root: root(undefined), packer: () => TARBALL })), 1, "no record stops");
  assert.equal(quiet(() => check({ root: root(JSON.stringify(record({ version: "0.8.2" }))), packer: () => TARBALL })), 1, "another version's record stops");
});

test("AC-2417-3: WHEN npm publishes the CLI THEN the digest check runs first (prepublishOnly)", () => {
  const scripts = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")).scripts;
  assert.equal(scripts.prepublishOnly, "node scripts/release-digest.mjs");
});
