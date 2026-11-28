// #626: pr-size.mjs's safe.directory trust (#432, decision 432-1) fails closed on a GIT_CONFIG_COUNT that git rejects, and
// the trust code lives in its own file so pr-size.mjs stays under the 300-line warning. insights-carry.mjs shares the gate (#544).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { SCRIPTS, checkout, git } from "./pr-rules-fakes.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(REPO, path), "utf8");

/** pr-size.mjs --base main in a checkout git takes for another user's (a fake git sets git's own
 * GIT_TEST_ASSUME_DIFFERENT_OWNER there). The operator's global config is a fake home whose `.gitconfig` lists `entries(root)`.
 * `env` adds variables. The fake logs each call as "<folder>\t<arguments>". */
function otherOwner({ entries = (root) => [root], env: extra = {} } = {}) {
  const dir = checkout();
  git(dir, "branch", "-M", "main");
  git(dir, "switch", "-q", "-c", "feat/5-share");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "a.ts"), "one\ntwo\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "branch");
  const root = realpathSync(dir);
  const fakes = tmp("onrails-owner-");
  const home = join(fakes, "home");
  mkdirSync(home);
  writeFileSync(join(home, ".gitconfig"), `[safe]\n${entries(root).map((entry) => `\tdirectory = ${entry}\n`).join("")}`);
  mkdirSync(join(fakes, "bin"));
  writeFileSync(join(fakes, "bin", "git"), `#!/bin/sh
printf '%s\\t%s\\n' "$PWD" "$*" >> "$FAKE_GIT_LOG"
case "$PWD" in "$OTHER_OWNER"|"$OTHER_OWNER"/*) GIT_TEST_ASSUME_DIFFERENT_OWNER=1; export GIT_TEST_ASSUME_DIFFERENT_OWNER;; esac
exec "$REAL_GIT" "$@"
`);
  chmodSync(join(fakes, "bin", "git"), 0o755);
  const log = join(fakes, "git.log");
  const env = safeEnv({ HOME: home, XDG_CONFIG_HOME: join(home, ".config"), OTHER_OWNER: root, FAKE_GIT_LOG: log, REAL_GIT: join(git(fakes, "--exec-path").trim(), "git"), GIT_CONFIG_COUNT: undefined, GIT_CONFIG_PARAMETERS: undefined, ...extra }, { bins: [join(fakes, "bin")] });
  const r = spawnSync(process.execPath, [join(dir, SCRIPTS, "pr-size.mjs"), "--base", "main"], { cwd: dir, encoding: "utf8", env });
  const calls = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => line.split("\t")) : [];
  return { ...r, root, calls };
}

const readsList = (r) => r.calls.some(([, args]) => / config --file /.test(args));
const refused = (r, why) => {
  assert.equal(r.status, 2, `${why}: ${r.stdout}`);
  assert.match(r.stderr, /dubious ownership/, why);
  assert.doesNotMatch(r.stdout, /changed lines counted/, why);
};
const counted = (r, why) => {
  assert.equal(r.status, 0, `${why}: ${r.stderr}`);
  assert.match(r.stdout, /HEAD against main: 2 changed lines counted/, why);
};

test("AC-626-1: WHEN GIT_CONFIG_COUNT is ` `, 0x0, 0.0 or 0e0 THEN pr-size.mjs refuses the checkout the same way it does for a nonzero count", unixOnly, () => {
  const nonzero = otherOwner({ env: { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.abbrev", GIT_CONFIG_VALUE_0: "12" } });
  refused(nonzero, "a nonzero count");
  assert.equal(readsList(nonzero), false, "a nonzero count reads no list");
  // git itself dies on each of these ("bogus count in GIT_CONFIG_COUNT"), though Number() reads each as 0.
  for (const count of [" ", "0x0", "0.0", "0e0", "0 ", "00", "+0"]) {
    const r = otherOwner({ env: { GIT_CONFIG_COUNT: count } });
    refused(r, `GIT_CONFIG_COUNT=${JSON.stringify(count)}`);
    assert.equal(r.stderr.replaceAll(r.root, "<root>"), nonzero.stderr.replaceAll(nonzero.root, "<root>"), `the same refusal as a nonzero count: ${JSON.stringify(count)}`);
    assert.equal(readsList(r), false, `no list is read for ${JSON.stringify(count)}`);
  }
});

test("AC-626-1: WHEN GIT_CONFIG_COUNT is unset, empty or exactly 0 THEN the operator's list still counts, as before", unixOnly, () => {
  counted(otherOwner(), "unset");
  counted(otherOwner({ env: { GIT_CONFIG_COUNT: "" } }), "empty");
  counted(otherOwner({ env: { GIT_CONFIG_COUNT: "0" } }), "0");
  counted(otherOwner({ env: { GIT_CONFIG_COUNT: "0", GIT_CONFIG_KEY_0: "safe.directory", GIT_CONFIG_VALUE_0: "" } }), "0 with a stray KEY_0 and VALUE_0");
});

test("AC-626-2: WHEN the global list holds a trailing /* entry THEN pr-size.mjs trusts nothing from it, and decision 432-1 says what git does", unixOnly, () => {
  refused(otherOwner({ entries: (root) => [`${dirname(root)}/*`] }), "the parent's /*");
  refused(otherOwner({ entries: (root) => [`${root}/*`] }), "the root's own /*");
  refused(otherOwner({ entries: () => ["/*"] }), "a bare /*");
  const decision = read("docs/decisions/432-1.md");
  assert.match(decision, /#626[\s\S]*trailing `\/\*` entry\. Current git does read it as a prefix/);
  assert.match(decision, /`\/srv\/\*` matches `\/srv\/repo` and not `\/srv`/);
  assert.match(decision, /narrower than git, and it refuses/);
});

test("AC-626-3: WHEN the trust code moves THEN pr-size.mjs is under 300 lines and still exports trustedRoot() for insights-carry.mjs", () => {
  const size = read(`${SCRIPTS}/pr-size.mjs`).split("\n").length;
  assert.ok(size < 300, `pr-size.mjs is ${size} lines`);
  assert.ok(read(`${SCRIPTS}/pr-size-trust.mjs`).split("\n").length < 300);
  assert.match(read(`${SCRIPTS}/pr-size.mjs`), /export \{ generated, trustedRoot \};/);
  assert.match(read(`${SCRIPTS}/insights-carry.mjs`), /import \{ trustedRoot \} from "\.\/pr-size\.mjs";/);
});
