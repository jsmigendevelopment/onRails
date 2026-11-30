import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { capture } from "./agent-identity-fakes.mjs";
import { fake, read, tmp, unixOnly } from "./helpers.mjs";
import { readProject } from "./preflight-fakes.mjs";

test("AC-932-5: preflight's async probes keep the token out of Node child traces", unixOnly, () => {
  const dir = readProject(), outside = tmp(), bin = join(outside, "bin");
  const token = "ghp_" + "Z".repeat(36);
  fake(bin, "git", "#!/bin/sh\nexit 1\n");
  fake(bin, "npm", "#!/bin/sh\nprintf 'https://registry.example.invalid/\\n'\n");
  fake(bin, "gh", `#!/bin/sh
case "$*" in
  'api rate_limit')
    [ "$GH_TOKEN" = '${token}' ] || exit 1
    printf '%s\\n' "\${NODE_DEBUG-unset} \${NODE_OPTIONS-unset}" > probe-env
    ;;
  'api --include user') printf 'HTTP/2.0 200 OK\\nX-OAuth-Scopes: repo\\n\\n{"login":"loop-agent"}\\n' ;;
esac
`);
  const preflight = fileURLToPath(new URL("../../.agents/skills/ask/scripts/preflight.mjs", import.meta.url));
  const { stdout, stderr } = capture(process.execPath, [preflight], dir, { HOME: outside, PATH: bin, TMPDIR: outside, GH_TOKEN: token,
    NODE_DEBUG: ["child", "process"].join("_"), NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --trace-warnings`.trim() });
  assert.ok(!stdout.includes(token) && !stderr.includes(token), "preflight traced a token");
  assert.match(stdout, /GitHub agent identity.*\bbroad\b/, stderr);
  assert.equal(read(dir, "probe-env"), "unset unset\n");
});
