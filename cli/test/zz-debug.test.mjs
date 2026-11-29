import { test } from "node:test";
import { spawnSync } from "node:child_process";

function sh(label, cmd) {
  const env = { ...process.env, CLI: process.cwd() };
  delete env.NODE_TEST_CONTEXT;
  delete env.ONRAILS_TEST_NODE;
  const r = spawnSync("sh", ["-c", cmd], { encoding: "utf8", env, timeout: 600_000, maxBuffer: 1 << 26 });
  process.stderr.write(`=== ${label} (status ${r.status})\n${r.stdout}${r.stderr}\n`);
}

const FENCE = 'cd "$CLI" && node --require ./test/safe-path-preload.mjs --test --test-reporter=tap test/local-gate-fence.test.mjs 2>&1 | grep -E -A12 "^not ok|^# (pass|fail|skipped)" | cut -c1-400 | head -60';

test("debug diag", { timeout: 900_000 }, () => {
  sh("fence umask002", `umask 002; ${FENCE}`);
  sh("fence umask022", `umask 022; ${FENCE}`);
  sh("mount mimic", 'cd "$CLI"; N=$(command -v node); sudo -n env "PATH=$PATH" sh -c \'d=$(mktemp -d); m=$(mktemp -d); unshare -rm sh -c "mount --bind \\"\\$1\\" \\"\\$2\\" && cd \\"\\$2\\" && PATH=/usr/bin:/bin exec \\"\\$3\\" \\"\\$4\\" \\"\\$2\\" --json" sh "$d" "$m" "$1" "$2"; echo "exit=$?"\' sh "$N" "$PWD/src/preflight.mjs" 2>&1 | head -40');
});
