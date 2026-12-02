import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { findCommand } from "../src/system.mjs";
import { exists, fake, put, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import {
  comparisonRepo, decision, defaultRef, fixtureCommit, git, linked, mainRef, runComparison,
} from "./fix-round-fixture.mjs";

test("Stored commit: a newer tracking SHA makes matching signatures inconclusive", () => {
  const { dir, sha, input } = comparisonRepo();
  git(dir, "update-ref", mainRef, sha);
  assert.deepEqual(runComparison(dir, input), linked);

  const newer = fixtureCommit(dir, "passing main", sha);
  git(dir, "update-ref", mainRef, newer);
  assert.equal(git(dir, "rev-parse", "HEAD"), sha);
  assert.deepEqual(runComparison(dir, input), decision("paired-rerun"));
  assert.deepEqual(runComparison(dir, input), decision("diagnose"));
  const failure = input.failures[0];
  const baseline = { ...failure.baseline, mainSha: newer, source: "paired", result: "pass", signature: undefined };
  assert.deepEqual(runComparison(dir, { ...input, mainSha: newer, failures: [{ ...failure, baseline }] }), decision("fix", 1));
});

test("No tracking ref: checked-out HEAD, local main and look-alike tags provide no baseline", () => {
  const { dir, sha, input } = comparisonRepo();
  for (const ref of ["refs/heads/origin/main", `refs/tags/${defaultRef}`, `refs/tags/${mainRef}`]) {
    git(dir, "update-ref", ref, sha);
  }
  assert.deepEqual(runComparison(dir, input), decision("paired-rerun"));
  assert.deepEqual(runComparison(dir, input), decision("diagnose"));
});

test("Local mode: a failure introduced by the head reaches fix using local main", () => {
  const { dir, sha, input } = comparisonRepo({ origin: false, mainMessage: "passing main" });
  const headSha = fixtureCommit(dir, "failing head", sha);
  git(dir, "update-ref", "refs/heads/feature", headSha);
  git(dir, "symbolic-ref", "HEAD", "refs/heads/feature");
  const failure = input.failures[0];
  const baseline = { ...failure.baseline, source: "paired", result: "pass", signature: undefined };
  const compared = { ...input, headSha, failures: [{ ...failure, headSha, baseline }] };
  assert.deepEqual(runComparison(dir, compared), decision("fix", 1));

  // An old tracking ref left after removing origin cannot override local main.
  git(dir, "update-ref", mainRef, headSha);
  assert.deepEqual(runComparison(dir, compared), decision("fix", 1));
  git(dir, "remote", "add", "origin", "fixture-origin");
  assert.deepEqual(runComparison(dir, compared), decision("paired-rerun"));
});

test("Git refs and tags: origin/HEAD takes precedence and an absent one falls back to packed origin/main", () => {
  const { dir, sha, input } = comparisonRepo();
  const old = fixtureCommit(dir, "old default", sha);
  const alternate = "refs/remotes/origin/stable";
  git(dir, "update-ref", alternate, sha);
  git(dir, "update-ref", mainRef, old);
  git(dir, "symbolic-ref", defaultRef, alternate);
  git(dir, "pack-refs", "--all");
  assert.deepEqual(runComparison(dir, input), linked);

  git(dir, "symbolic-ref", "--delete", defaultRef);
  const switched = { ...input, mainSha: old, failures: [{
    ...input.failures[0], baseline: { ...input.failures[0].baseline, mainSha: old },
  }] };
  assert.deepEqual(runComparison(dir, switched), linked);
});

test("Older Git: packed origin/main is used only when origin/HEAD is absent", unixOnly, () => {
  const { dir, sha, input } = comparisonRepo();
  git(dir, "update-ref", mainRef, sha);
  git(dir, "pack-refs", "--all");
  fake(dir, "bin/git", `#!/bin/sh
for arg do
  [ "$arg" = "--exists" ] && exit 129
done
exec "$FIX_ROUND_GIT" "$@"
`);
  const env = safeEnv({ FIX_ROUND_GIT: findCommand("git") }, { bins: [join(dir, "bin")] });
  assert.deepEqual(runComparison(dir, input, { env }), linked);

  const alternate = "refs/remotes/origin/stable";
  const current = fixtureCommit(dir, "current default", sha);
  git(dir, "update-ref", alternate, current);
  git(dir, "symbolic-ref", defaultRef, alternate);
  const failure = input.failures[0];
  const onDefault = { ...input, mainSha: current, failures: [{
    ...failure, baseline: { ...failure.baseline, mainSha: current },
  }] };
  assert.deepEqual(runComparison(dir, onDefault, { env }), linked);

  git(dir, "update-ref", "--no-deref", defaultRef, current);
  assert.deepEqual(runComparison(dir, onDefault, { env }), linked);

  git(dir, "symbolic-ref", defaultRef, "refs/remotes/origin/missing");
  assert.deepEqual(runComparison(dir, input, { env }), decision("paired-rerun"));

  put(dir, `.git/${defaultRef}`, "invalid ref\n");
  assert.deepEqual(runComparison(dir, { ...input, issue: 1201 }, { env }), decision("paired-rerun"));

  put(dir, `.git/${defaultRef}`, "d".repeat(sha.length) + "\n");
  assert.deepEqual(runComparison(dir, { ...input, issue: 1202 }, { env }), decision("paired-rerun"));
});

test("Git refs: origin/HEAD preserves a trailing nonbreaking space in its target", () => {
  const { dir, sha, input } = comparisonRepo();
  const current = fixtureCommit(dir, "current default", sha);
  const stable = "refs/remotes/origin/stable";
  const spaced = `${stable}\u00a0`;
  git(dir, "update-ref", stable, sha);
  git(dir, "update-ref", spaced, current);
  git(dir, "symbolic-ref", defaultRef, spaced);

  assert.deepEqual(runComparison(dir, input), decision("paired-rerun"));
  const failure = input.failures[0];
  const refreshed = { ...input, mainSha: current, failures: [{
    ...failure, baseline: { ...failure.baseline, mainSha: current },
  }] };
  assert.deepEqual(runComparison(dir, refreshed), linked);
});

test("Git refs: an undecodable origin/HEAD target stays inconclusive", unixOnly, () => {
  const { dir, sha, input } = comparisonRepo();
  const stable = "refs/remotes/origin/stable";
  git(dir, "update-ref", `${stable}\ufffd`, sha);
  put(dir, `.git/${defaultRef}`, Buffer.concat([Buffer.from(`ref: ${stable}`), Buffer.from([0xff, 0x0a])]));
  assert.deepEqual(runComparison(dir, input), decision("paired-rerun"));
});

test("Git refs and tags: a broken or unusable origin/HEAD cannot be rescued by origin/main", () => {
  const { dir, sha, input } = comparisonRepo();
  git(dir, "update-ref", mainRef, sha);
  git(dir, "symbolic-ref", defaultRef, "refs/remotes/origin/missing");
  assert.deepEqual(runComparison(dir, input), decision("paired-rerun"));

  git(dir, "symbolic-ref", defaultRef, "refs/heads/main");
  assert.deepEqual(runComparison(dir, { ...input, issue: 1201 }), decision("paired-rerun"));

  const blob = git(dir, "rev-parse", "HEAD:cli/test/example.test.mjs");
  git(dir, "update-ref", "--no-deref", defaultRef, blob);
  const failure = input.failures[0];
  const matchingBlob = { ...input, issue: 1202, mainSha: blob, failures: [{
    ...failure, baseline: { ...failure.baseline, mainSha: blob },
  }] };
  assert.deepEqual(runComparison(dir, matchingBlob), decision("paired-rerun"));

  put(dir, `.git/${defaultRef}`, "invalid ref\n");
  assert.deepEqual(runComparison(dir, { ...input, issue: 1203 }), decision("paired-rerun"));
});

test("No remote call: Git reads only local refs and objects even in a promisor checkout", unixOnly, () => {
  const { dir, sha, input } = comparisonRepo();
  git(dir, "update-ref", mainRef, sha);
  git(dir, "update-ref", "refs/tags/local", sha);
  git(dir, "config", "remote.origin.url", "onrails-trap::unused");
  git(dir, "config", "remote.origin.promisor", "true");
  git(dir, "config", "extensions.partialClone", "origin");
  git(dir, "config", "protocol.onrails-trap.allow", "always");
  const snapshot = () => git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/remotes/origin", "refs/tags");
  const bin = join(dir, "bin");
  const log = join(dir, "git calls.log");
  const transport = join(dir, "transport ran");
  fake(dir, "bin/git-remote-onrails-trap", `#!/bin/sh
printf 'transport ran' > "$FIX_ROUND_TRANSPORT"
exit 99
`);
  fake(dir, "bin/git", `#!/bin/sh
printf '%s|%s|%s|%s\\n' "$GIT_ALLOW_PROTOCOL" "$GIT_NO_LAZY_FETCH" "$GIT_TERMINAL_PROMPT" "$*" >> "$FIX_ROUND_LOG"
command="$1"
if [ "$1" = "--no-replace-objects" ] && [ "$2" = "-c" ] && [ "$3" = "core.fsmonitor=false" ]; then
  command="$4"
fi
case "$command" in
  show-ref|symbolic-ref|cat-file) exec "$FIX_ROUND_GIT" "$@" ;;
  remote) [ "$#" -eq 4 ] && exec "$FIX_ROUND_GIT" "$@" ;;
  *) exit 99 ;;
esac
`);
  const env = safeEnv({
    FIX_ROUND_GIT: findCommand("git"), FIX_ROUND_LOG: log, FIX_ROUND_TRANSPORT: transport,
    GIT_ALLOW_PROTOCOL: "onrails-trap", GIT_NO_LAZY_FETCH: "0", GIT_TERMINAL_PROMPT: "1",
  }, { bins: [bin] });
  const before = snapshot();
  assert.deepEqual(runComparison(dir, input, { env }), linked);
  assert.equal(snapshot(), before);

  const missing = "d".repeat(sha.length);
  put(dir, `.git/${defaultRef}`, missing + "\n");
  const broken = { ...input, mainSha: missing, failures: [{
    ...input.failures[0], baseline: { ...input.failures[0].baseline, mainSha: missing },
  }] };
  assert.deepEqual(runComparison(dir, broken, { env }), decision("paired-rerun"));
  assert.ok(!exists(dir, "transport ran"));
  const calls = readFileSync(log, "utf8").trim().split("\n").map((line) => line.split("|"));
  assert.ok(calls.some(([, , , argv]) => argv.includes(`show-ref --verify --hash -- ${mainRef}`)));
  assert.ok(calls.some(([, , , argv]) => argv.includes(`cat-file -t ${sha}`)));
  for (const [allowedProtocols, noLazyFetch, prompt, argv] of calls) {
    assert.match(argv, /^(?:--no-replace-objects -c core\.fsmonitor=false )?(?:(?:show-ref|symbolic-ref|cat-file)(?: |$)|remote$)/);
    assert.doesNotMatch(argv, /(?:^| )(?:fetch|ls-remote|upload-pack|send-pack|receive-pack)(?: |$)/);
    assert.deepEqual([allowedProtocols, noLazyFetch, prompt], ["", "1", "0"]);
  }
});

test("Git setup and environment: the installed helper uses its own checkout from another worktree", unixOnly, () => {
  const { dir, sha, input } = comparisonRepo();
  git(dir, "update-ref", mainRef, sha);
  const outside = comparisonRepo();
  const wrong = fixtureCommit(outside.dir, "other main", outside.sha);
  git(outside.dir, "update-ref", mainRef, wrong);
  const linkedDir = join(tmp(), "linked head worktree");
  git(outside.dir, "worktree", "add", "--detach", linkedDir);

  const sentinel = "unexpected Git program";
  const hook = `#!/bin/sh
printf 'called' > "$FIX_ROUND_SENTINEL"
`;
  fake(dir, "hooks/reference-transaction", hook);
  fake(dir, "hooks/post-checkout", hook);
  fake(dir, "hooks/fsmonitor", hook);
  git(dir, "config", "core.hooksPath", join(dir, "hooks"));
  git(dir, "config", "core.fsmonitor", join(dir, "hooks", "fsmonitor"));
  const env = safeEnv({
    GIT_DIR: join(outside.dir, ".git"), GIT_WORK_TREE: linkedDir, GIT_COMMON_DIR: join(outside.dir, ".git"),
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.bare", GIT_CONFIG_VALUE_0: "true",
    GIT_CONFIG_PARAMETERS: "invalid config parameters", FIX_ROUND_SENTINEL: join(dir, sentinel),
  });
  assert.deepEqual(runComparison(dir, input, { cwd: linkedDir, env }), linked);
  const uncertain = { ...input, failures: [{ ...input.failures[0], uncertain: true }] };
  assert.deepEqual(runComparison(dir, uncertain, { cwd: linkedDir, env }), decision("paired-rerun"));
  assert.ok(exists(dir, ".onrails/fix-rounds/1200"));
  assert.ok(!exists(outside.dir, ".onrails/fix-rounds"));
  assert.ok(!exists(linkedDir, ".onrails/fix-rounds"));
  assert.ok(!exists(dir, sentinel));
});

test("Record and timing: a hung Git read returns a pending comparison within the process bound", unixOnly, () => {
  const { dir, input } = comparisonRepo();
  fake(dir, "bin/git", `#!/bin/sh
printf 'started' > "$FIX_ROUND_HANG"
exec node -e 'setTimeout(() => {}, 30_000)'
`);
  const env = safeEnv({ FIX_ROUND_HANG: join(dir, "git started") }, { bins: [join(dir, "bin")] });
  assert.deepEqual(runComparison(dir, input, { env }), decision("paired-rerun"));
  assert.ok(exists(dir, "git started"));
});
