// The skill updates origin separately from the local-only gatherer.
import { realSys } from "../../ask/scripts/preflight-sys.mjs";

const result = await realSys().run("git", ["fetch", "origin"], {
  timeout: 60_000,
  env: { GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: "ssh -o BatchMode=yes" },
});
process.exitCode = result?.ok ? 0 : 1;
