// The skill updates origin separately from the local-only gatherer.
import { realSys } from "../../ask/scripts/preflight-sys.mjs";

const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/^(GIT_ASKPASS|SSH_ASKPASS|GIT_TERMINAL_PROMPT|GIT_SSH_COMMAND)$/i.test(name)));
const result = await realSys({ env }).run("git", ["fetch", "origin"], {
  timeout: 60_000,
  config: ["core.askPass=", "credential.interactive=never"],
  env: { GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: "ssh -o BatchMode=yes" },
});
process.exitCode = result?.ok ? 0 : 1;
