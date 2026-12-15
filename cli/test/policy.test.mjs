// #2075: policy.mjs reads one versioned authority policy. The most restrictive rule wins, a missing or malformed rule
// reads as "owner", and only a person-originated decision record lets a change widen a class.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv, tmp } from "./helpers.mjs";
import { git } from "./pr-rules-fakes.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/policy.mjs", import.meta.url));
const DEFAULTS = readFileSync(fileURLToPath(new URL("../../.agents/skills/coordinate/templates/authority.toml", import.meta.url)), "utf8");
const POLICY = "docs/authority.toml";

const record = (id, originator) => `# Decision ${id}\n\n- **Date:** 2026-12-15\n- **Decision:** Let agents deploy to production.\n- **Why:** Because.\n- **Originator:** ${originator}\n`;
const restriction = (originator) => `\n[[restriction]]\nclass = "merge"\nlane = "risky"\nauthority = "owner"\ndecision = "docs/decisions/9-1.md"\noriginator = "${originator}"\n`;

function write(dir, files) {
  for (const [path, text] of Object.entries(files)) mkdirSync(dirname(join(dir, path)), { recursive: true }), writeFileSync(join(dir, path), text);
}

/** A folder holding `files`, a project checkout with no git. */
function project(files = {}) {
  const dir = tmp("onrails-policy-");
  write(dir, files);
  return dir;
}

/** A git repo whose first commit holds the kit's defaults as its policy, and a second commit that writes `files`. */
function history(files) {
  const dir = project({ [POLICY]: DEFAULTS });
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "policy");
  write(dir, files);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "change");
  return dir;
}

const run = (dir, args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: "utf8", env: safeEnv() });
const policy = (dir, ...args) => run(dir, [...args, "--repo", dir]);
const party = (r) => r.stdout.split("\n")[0];

test("AC-2075-1: WHEN two rules apply to one action and one says \"owner\" THEN `check` prints \"owner\" and both sources", () => {
  const dir = project({ [POLICY]: DEFAULTS + restriction("AI pick, not reviewed") });
  const r = policy(dir, "check", "merge", "--lane", "risky");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(party(r), "owner");
  assert.match(r.stdout, /authority\.merge\.risky = "agent_with_audit"/);
  assert.match(r.stdout, /restriction 1 = "owner" .*docs\/decisions\/9-1\.md.*agent-originated.*decides/);
  // Another lane isn't restricted.
  assert.equal(party(policy(dir, "check", "merge", "--lane", "normal")), "agent_with_audit");
});

test("AC-2075-2: WHEN a commit changes a class from \"owner\" to \"agent\" with an agent-originated decision record THEN `check` fails naming the class; WHEN the record is person-originated THEN it passes", () => {
  const widened = DEFAULTS.replace('production_deploy = "owner"', 'production_deploy = "agent"');
  const agent = history({ [POLICY]: widened, "docs/decisions/9-1.md": record("9-1", "AI pick, not reviewed") });
  const refused = policy(agent, "check", "--commit", "HEAD");
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.stderr, /production_deploy.*"owner" to "agent"/);
  assert.match(refused.stderr, /docs\/decisions\/9-1\.md.*not person-originated/);

  const person = history({ [POLICY]: widened, "docs/decisions/9-1.md": record("9-1", "person (the owner, 2026-12-15)") });
  const passed = policy(person, "check", "production_deploy", "--commit", "HEAD");
  assert.equal(passed.status, 0, passed.stderr);
  assert.equal(party(passed), "agent");
  assert.match(passed.stdout, /production_deploy.*person-originated.*docs\/decisions\/9-1\.md/);
});

test("AC-2075-2: WHEN a commit widens a class with no decision record, or lifts a restriction THEN `check` fails naming the class", () => {
  const bare = policy(history({ [POLICY]: DEFAULTS.replace('new_spend = "owner"', 'new_spend = "family_coordinator"') }), "check", "--commit", "HEAD");
  assert.equal(bare.status, 1);
  assert.match(bare.stderr, /new_spend.*no decision record/);

  const dir = history({ [POLICY]: DEFAULTS + restriction("AI pick, not reviewed") });
  write(dir, { [POLICY]: DEFAULTS, "docs/decisions/9-2.md": record("9-2", "AI pick, not reviewed") });
  git(dir, "commit", "-qam", "lift");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "record");
  const lifted = policy(dir, "check", "--commit", "HEAD", "--base", "HEAD~2");
  assert.equal(lifted.status, 1);
  assert.match(lifted.stderr, /merge \(lane risky\)/);
});

test("AC-2075-3: WHEN an action class is missing from the policy THEN `check` returns \"owner\" (fail closed)", () => {
  const dir = project({ [POLICY]: DEFAULTS.replace('public_claim = "owner"\n', "") });
  for (const name of ["public_claim", "teleport"]) {
    const r = policy(dir, "check", name);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(party(r), "owner");
    assert.match(r.stdout, new RegExp(`no rule for ${name}.*fail closed`));
  }
  const unknownLane = policy(dir, "check", "merge");
  assert.equal(party(unknownLane), "owner");
  assert.match(unknownLane.stdout, /merge\.unknown_risk = "hold"/);
});

test("AC-2075-4: WHEN `replay` reads a fixture with two identical cases decided differently THEN it prints both and exits non-zero", () => {
  const dir = project({
    "cases/a.json": JSON.stringify([{ id: "c1", case: { class: "merge", lane: "risky", facts: { tests: "pass", review: "approve" } }, decision: "agent" }]),
    "cases/b.json": JSON.stringify({ id: "c2", case: { facts: { review: "approve", tests: "pass" }, lane: "risky", class: "merge" }, decision: "owner" }),
    "cases/c.json": JSON.stringify({ id: "c3", case: { class: "merge", lane: "tiny", facts: {} }, decision: "agent" }),
  });
  const r = run(dir, ["replay", join(dir, "cases")]);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /c1 \(a\.json\): "agent"/);
  assert.match(r.stdout, /c2 \(b\.json\): "owner"/);
  assert.doesNotMatch(r.stdout, /c3/);

  const same = project({ "cases/a.json": JSON.stringify({ id: "c1", case: { x: 1 }, decision: "agent" }), "cases/b.json": JSON.stringify({ id: "c2", case: { x: 1 }, decision: "agent" }) });
  const ok = run(same, ["replay", join(same, "cases")]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /2 cases, no identical cases decided differently/);
});

test("AC-2075-5: WHEN the policy file is absent THEN the kit defaults apply and `check` says so", () => {
  const r = policy(project(), "check", "routine_implementation");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(party(r), "agent");
  assert.match(r.stdout, /docs\/authority\.toml is absent: the kit defaults apply/);
  assert.equal(party(policy(project(), "check", "production_deploy")), "owner");
});

test("AC-2075-3: WHEN a value isn't a tier THEN that class reads as \"owner\", never \"agent\"", () => {
  for (const value of ['3', '"Agent"', '"agent "', '["agent"]', 'true', '"agent\\u200b"']) {
    const dir = project({ [POLICY]: DEFAULTS.replace('routine_implementation = "agent"', `routine_implementation = ${value}`) });
    const r = policy(dir, "check", "routine_implementation");
    assert.equal(party(r), "owner", value);
    assert.match(r.stdout, /isn't a tier: fail closed/, value);
  }
});

test("AC-2075-3: WHEN the policy is malformed, hides a character or names __proto__ THEN it is refused and every class reads as \"owner\"", () => {
  const cases = [
    ["routine_implementation = \"agent\n", /line \d+/],
    [DEFAULTS.replace("routine_implementation", '"routine‮implementation"'), /hidden or bidi character/],
    [DEFAULTS.replace('[merge]', "# a comment ⁦with an isolate⁩\n[merge]"), /hidden or bidi character/],
    [DEFAULTS.replace("schema = 1", "schema = 2"), /schema must be 1/],
    [DEFAULTS.replace('unknown_risk = "hold"', 'unknown_risk = "merge"'), /merge\.unknown_risk must be "hold"/],
    [DEFAULTS + '\n[authority.__proto__]\nproduction_deploy = "agent"\n', /__proto__/],
    [DEFAULTS + '\n[[restriction]]\nclass = "merge"\nauthority = "owner"\n', /restriction 1.*decision/],
  ];
  for (const [text, why] of cases) {
    const r = policy(project({ [POLICY]: text }), "check", "routine_implementation");
    assert.equal(r.status, 1, text);
    assert.equal(party(r), "owner", text);
    assert.match(r.stdout + r.stderr, why, text);
  }
  assert.equal({}.production_deploy, undefined);
});

test("AC-2075-3: WHEN the class asked for holds a hidden or bidi character THEN `check` refuses it", () => {
  const r = policy(project(), "check", "routine‮implementation");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /hidden or bidi character/);
  assert.equal(r.stdout, "");
});

// #2307 review: a quoted or escaped __proto__ key passed the text search, and main's TOML reader wrote through it onto
// Object.prototype. Each spelling is checked inside the child that parses it, where pollution would show.
const PROTO_KEYS = [
  '[authority."__proto__"]\nlane = "normal"\n',
  '[authority."\\u005f_proto__"]\nlane = "normal"\n',
  '[authority]\n"\\u005F_proto__".lane = "normal"\n',
  '[[restriction."\\u005f_proto__"]]\nlane = "normal"\n',
  '[authority."\\u0063onstructor"]\nlane = "normal"\n',
  '[authority.prototype]\nlane = "normal"\n',
];
const READER = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/policy-read.mjs", import.meta.url));
const CHILD = `import { pathToFileURL } from "node:url";
const before = Object.getOwnPropertyNames(Object.prototype).length;
const { readPolicy } = await import(pathToFileURL(process.argv[1]).href);
let input = "";
for await (const chunk of process.stdin) input += chunk;
const results = JSON.parse(input).map((text) => readPolicy(text, "docs/authority.toml").refused ?? null);
console.log(JSON.stringify({ results, added: Object.getOwnPropertyNames(Object.prototype).length - before, lane: ({}).lane ?? null }));`;

test("AC-2075-3: WHEN a key spells __proto__, constructor or prototype quoted or escaped THEN the policy is refused and the reading process's Object.prototype gains nothing", () => {
  const texts = PROTO_KEYS.map((key) => DEFAULTS + "\n" + key);
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", CHILD, READER], { input: JSON.stringify(texts), encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  const { results, added, lane } = JSON.parse(r.stdout);
  assert.equal(added, 0);
  assert.equal(lane, null);
  results.forEach((refused, i) => assert.match(refused ?? "not refused", /__proto__|constructor|prototype/, PROTO_KEYS[i]));
});

test("AC-2075-2: WHEN an escaped __proto__ key would unset a stored owner restriction's lane THEN `check` reads owner and `check --commit` refuses the change", () => {
  const restricted = DEFAULTS + '\n[[restriction]]\nclass = "merge"\nauthority = "owner"\ndecision = "docs/decisions/9-1.md"\noriginator = "AI pick, not reviewed"\n';
  const polluted = restricted + '\n[authority."\\u005f_proto__"]\nlane = "normal"\n';
  const now = policy(project({ [POLICY]: polluted }), "check", "merge", "--lane", "risky");
  assert.equal(now.status, 1);
  assert.equal(party(now), "owner");
  assert.match(now.stderr, /Object\.prototype/);

  const dir = history({ [POLICY]: restricted });
  write(dir, { [POLICY]: polluted });
  git(dir, "commit", "-qam", "pollute");
  const change = policy(dir, "check", "--commit", "HEAD");
  assert.equal(change.status, 1, change.stdout);
  assert.doesNotMatch(change.stdout, /No class widened/);
  assert.match(change.stderr, /can't be read.*Object\.prototype/);
});
