import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

// #3063 slice 4: a registered owner ask repeats every four hours ("keep X going"). The agent reads ask's "A job the
// owner asks for", then references/ledger.md, "Standing rows", to find the row's interval and standing proof. A
// shorter reference must keep both fields, the way to read them off the existing row, the stall check and the
// withdraw command, and must send a registered row to `list`, not back through registration.
const SOURCE = ".agents/skills/ask/references/ledger.md";
const COPY = ".claude/skills/ask/references/ledger.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole reference on 42d8d9313 and on aimain 0ea538d5, the base of this slice.
const BEFORE_BYTES = 1955;
const LEDGER = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/ledger.mjs", import.meta.url));

const text = read(SOURCE);
const entry = read(".agents/skills/ask/SKILL.md");
const section = (src, heading) => {
  const start = src.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `has "## ${heading}"`);
  const end = src.indexOf("\n## ", start + heading.length + 4);
  return src.slice(start, end === -1 ? undefined : end);
};
const standing = section(text, "Standing rows");

test("AC-1913124-1: WHEN a request repeats every four hours THEN the entry routes a \"keep X going\" row to ledger.md", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  const job = section(entry, "A job the owner asks for");
  assert.match(job, /recovering after a restart or a "keep X going" row\? Load `references\/ledger\.md` now/);
  assert.match(section(entry, "References"), /\| `references\/ledger\.md` \| .*set up a "keep X going" row:/);
  // The route keeps the proof rule: the entry, read first on every route, still states it.
  assert.ok(job.includes("Never call the job started without its alive proof, or done without its proof."));
});

test("AC-1913124-1: WHEN the row is already registered THEN Standing rows names its interval and proof and does not register again", () => {
  assert.match(standing, /"Keep X going" is a row with an interval and a standing proof\./);
  assert.ok(standing.includes('Include `"every":4,"proof":"commit:main"` for a merge to main every 4 hours.'), "the four-hour example");
  assert.match(standing, /Already registered\? `list --json` shows its `every` and `proof`: don't register again\./);
  assert.doesNotMatch(standing, /ledger\.mjs register/, "the standing route never repeats new ask registration");
  assert.match(standing, /`ledger\.mjs check` lists a silent stall as standing-missed\./);
  assert.match(standing, /It never closes on proof: when the owner calls it off, `node \.agents\/skills\/coordinate\/scripts\/ledger\.mjs withdraw <id> --project <project> --words "<the owner's words>"`\./);
  // The other branches stay: registration, retry identity and restart recovery each keep their section.
  assert.match(section(text, "Register new asks"), /ledger\.mjs register --project <project>` once, with JSON on stdin/);
  assert.match(section(text, "Retry an existing ask"), /goes to the existing ID with the `retry` command in `coordinate` step 4\. Don't register it, and never change the source to replay a message\./);
  assert.match(section(text, "Recover after a restart"), /ledger\.mjs list --project <project> --json` and carry on with the existing IDs, terms and attempts\. Don't register again\./);
});

test("AC-1913124-1: WHEN the documented fields are used THEN ledger.mjs stores them, lists them and refuses a second registration", () => {
  const dir = tmp("onrails-lean-ledger-"), home = tmp("onrails-lean-ledger-home-");
  const git = (args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { env: safeEnv({ GIT_AUTHOR_DATE: "2026-12-15T08:00:00Z", GIT_COMMITTER_DATE: "2026-12-15T08:00:00Z" }), stdio: ["ignore", "pipe", "ignore"] });
  git(["init", "-q", "-b", "main"]);
  git(["remote", "add", "origin", "https://github.com/acme/app"]);
  git(["commit", "-q", "--allow-empty", "-m", "start"]);
  git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
  const run = (args, now, input) => spawnSync(process.execPath, [LEDGER, ...args, "--project", "app"], { cwd: dir, input, encoding: "utf8", env: safeEnv({ HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOW: now, ONRAILS_TRUSTED_ACCOUNTS: "me" }) });
  const ask = { job: "Keep main moving", owner: "lane-a", restrictions: [], where: "visible", every: 4, proof: "commit:main", check_by: "2026-12-16T10:00Z" };
  const body = JSON.stringify({ source: "chat/43", asks: [ask] });

  const reg = run(["register"], "2026-12-15T10:00:00Z", body);
  assert.equal(reg.status, 0, reg.stderr);
  const rows = JSON.parse(run(["list", "--json"], "2026-12-15T10:01:00Z").stdout);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].every, 4, "list --json shows the interval");
  assert.equal(rows[0].proof, "commit:main", "list --json shows the standing proof");
  // Registering the same message again is refused: the existing row is the one to use.
  assert.notEqual(run(["register"], "2026-12-15T10:02:00Z", body).status, 0);

  writeFileSync(join(dir, "issues.json"), "[]");
  writeFileSync(join(dir, "prs.json"), "[]");
  const late = run(["check", "--github", "issues.json", "--github", "prs.json"], "2026-12-15T15:00:00Z");
  assert.match(late.stdout, /standing-missed/, "a silent stall past four hours is standing-missed");
  assert.notEqual(run(["close", rows[0].id], "2026-12-15T15:01:00Z").status, 0, "a standing row never closes on proof");
  assert.equal(run(["withdraw", rows[0].id, "--words", "stop that"], "2026-12-15T15:02:00Z").status, 0);
});

test("AC-1913124-2: WHEN the scenario is replayed THEN its required reading, the entry plus ledger.md, is smaller", () => {
  // The entry is unchanged by this slice, so the route's total falls by exactly what ledger.md lost.
  const size = Buffer.byteLength(text, "utf8");
  assert.ok(size < BEFORE_BYTES, `ledger.md is ${size} B, under ${BEFORE_BYTES} B`);
  assert.equal(Buffer.byteLength(read(COPY), "utf8"), size, "both trees charge the same bytes");
});
