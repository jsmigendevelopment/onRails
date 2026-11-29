import { test } from "node:test";
import { spawnSync } from "node:child_process";

function sh(label, cmd) {
  const env = { ...process.env, CLI: process.cwd() };
  delete env.NODE_TEST_CONTEXT;
  delete env.ONRAILS_TEST_NODE;
  const r = spawnSync("sh", ["-c", cmd], { encoding: "utf8", env, timeout: 600_000, maxBuffer: 1 << 26 });
  process.stderr.write(`=== ${label} (status ${r.status})\n${r.stdout}${r.stderr}\n`);
}

test("debug diag", { timeout: 900_000 }, () => {
  sh("sudo mount test with the real node", 'cd "$CLI"; N=$(ls -d /opt/hostedtoolcache/node/*/x64/bin/node | head -1); ls -ld "$N" /opt/hostedtoolcache; echo "N=$N"; sudo -n env "PATH=$(dirname $N):/usr/bin:/bin" "$N" --require ./test/safe-path-preload.mjs --test --test-reporter=tap test/preflight-path.test.mjs 2>&1 | grep -E -A24 "^not ok|AC-182-2: WHEN a PATH folder is the repo mounted|^# (pass|fail|skipped)" | cut -c1-300 | head -70');
});
