import { test } from "node:test";
import { spawnSync } from "node:child_process";

const SH = `
id; umask; node --version; git --version
echo "--- system gitconfig"; cat /etc/gitconfig 2>&1 | head -20; git config --system -l 2>&1 | head
echo "--- go"; command -v go; ls -l /usr/bin/go /bin/go 2>&1; echo "$PATH"
echo "--- sudo/userns"; sudo -n true && echo sudo-ok
sysctl kernel.apparmor_restrict_unprivileged_userns kernel.unprivileged_userns_clone 2>&1
unshare -rm true; echo "unshare=$?"
sudo -n unshare -rm true; echo "sudo-unshare=$?"
echo "--- group"; getent group "$(id -g)"; getent passwd "$(id -un)"
ls -ld /home/runner/work/onrails /home/runner/work/_temp /usr /usr/bin
echo "--- control"
d=$(mktemp -d); cd "$d"; git init -q .
GIT_TEST_ASSUME_DIFFERENT_OWNER=1 GIT_CONFIG_GLOBAL=/dev/null git rev-parse --show-toplevel; echo "s1=$?"
GIT_TEST_ASSUME_DIFFERENT_OWNER=1 GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git rev-parse --show-toplevel; echo "s2=$?"
GIT_TEST_ASSUME_DIFFERENT_OWNER=1 git config --show-origin -l
env | sort | grep -i "^GIT\\|^HOME\\|^XDG\\|^TMP\\|^RUNNER_TEMP"
`;

function suite(label, prefix, node) {
  const cmd = `${prefix}cd "$CLI" && ${node} --require ./test/safe-path-preload.mjs --test --test-reporter=tap $(ls test/*.test.mjs | grep -v zz-debug) 2>&1 | grep -E "^(not ok|# (tests|pass|fail|skipped))|rror" | cut -c1-300 | head -80`;
  const env = { ...process.env, CLI: process.cwd() };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync("sh", ["-c", cmd], { encoding: "utf8", env, timeout: 1_200_000, maxBuffer: 1 << 26 });
  process.stderr.write(`=== SUITE ${label}\n${r.stdout}${r.stderr}\n`);
}

test("debug diag", { timeout: 1_800_000 }, () => {
  const r = spawnSync("sh", ["-c", SH], { encoding: "utf8" });
  process.stderr.write(`=== DIAG\n${r.stdout}${r.stderr}\n`);
  suite("node22 umask002", "umask 002; ", "node");
  const m = spawnSync("sh", ["-c", 'cd "$CLI" && sudo -n env "PATH=$PATH" node --require ./test/safe-path-preload.mjs --test --test-reporter=tap test/preflight-path.test.mjs 2>&1 | grep -E "^(not ok|ok .*mounted|# (tests|pass|fail|skipped))" | cut -c1-250'], { encoding: "utf8", env: { ...process.env, CLI: process.cwd(), NODE_TEST_CONTEXT: undefined } });
  process.stderr.write(`=== SUDO MOUNT TEST\n${m.stdout}${m.stderr}\n`);
  const v = spawnSync("sh", ["-c", "npx -y node@24.22.3 --version"], { encoding: "utf8", timeout: 300_000 });
  process.stderr.write(`=== npx node24: ${v.stdout}${v.stderr}\n`);
  if (v.status === 0) suite("node24 umask022", "umask 022; ", "npx -y node@24.22.3");
});
