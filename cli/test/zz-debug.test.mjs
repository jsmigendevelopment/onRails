import { test } from "node:test";
import { spawnSync } from "node:child_process";

function sh(label, cmd) {
  const env = { ...process.env, CLI: process.cwd() };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync("sh", ["-c", cmd], { encoding: "utf8", env, timeout: 600_000, maxBuffer: 1 << 26 });
  process.stderr.write(`=== ${label} (status ${r.status})\n${r.stdout}${r.stderr}\n`);
}

test("debug diag", { timeout: 900_000 }, () => {
  sh("fence umask002", 'umask 002; cd "$CLI" && node --require ./test/safe-path-preload.mjs --test --test-reporter=tap test/local-gate-fence.test.mjs 2>&1 | grep -E -A24 "^not ok" | cut -c1-400 | head -80');
  sh("fence umask022", 'umask 022; cd "$CLI" && node --require ./test/safe-path-preload.mjs --test --test-reporter=tap test/local-gate-fence.test.mjs 2>&1 | grep -E "^(not ok|# (pass|fail|skipped))" | cut -c1-200');
  sh("mount by hand", 'd=$(mktemp -d); m=$(mktemp -d); sudo -n unshare -rm sh -c \'mount --bind "$1" "$2" && echo mounted && ls "$2" && id\' sh "$d" "$m" 2>&1');
  sh("mount test by hand", 'cd "$CLI" && sudo -n env "PATH=$PATH" node --require ./test/safe-path-preload.mjs --test --test-reporter=tap test/preflight-path.test.mjs 2>&1 | grep -E -B2 -A30 "^not ok" | cut -c1-400 | head -60; echo; echo "PATH=$PATH"');
  sh("mount manual preflight", 'cd "$CLI"; d=$(mktemp -d); m=$(mktemp -d); sudo -n unshare -rm sh -c \'mount --bind "$1" "$2" && cd "$2" && PATH=/usr/bin:/bin exec "$3" "$4" "$2" --json\' sh "$d" "$m" "$(command -v node)" "$PWD/src/preflight.mjs" 2>&1 | head -30');
});
